const express = require('express');
const router = express.Router();
const axios = require('axios');
const { v4: uuidv4 } = require('uuid');
const fs = require('fs');
const path = require('path');
const logger = require('../utils/logger');

// Create results directory if it doesn't exist
const resultsDir = path.join(__dirname, '../data/ai_results');
if (!fs.existsSync(resultsDir)) {
  fs.mkdirSync(resultsDir, { recursive: true });
}

const GOOGLE_API_KEY = process.env.GOOGLE_API_KEY;
const GEMINI_API_URL = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';

// Log API key status (not the actual key)
logger.info(`Gemini API Key status: ${GOOGLE_API_KEY ? 'Loaded' : 'Missing'}`);

if (!GOOGLE_API_KEY) {
  logger.error('GOOGLE_API_KEY is missing from environment variables');
}

const geminiClient = axios.create({
  baseURL: GEMINI_API_URL,
  headers: {
    'Content-Type': 'application/json'
  },
  params: { key: GOOGLE_API_KEY },
  timeout: 120000
});

const sendGemini = async (body) => {
  return await geminiClient.post('', body);
};

// Middleware to require API key
const requireApiKey = (req, res, next) => {
  if (GOOGLE_API_KEY) return next();
  logger.error('CRITICAL: GOOGLE_API_KEY is not configured on the server.');
  return res.status(400).json({ error: 'GOOGLE_API_KEY is not configured on the server.' });
};

// Create an axios instance for internal API calls
const internalApiClient = axios.create({
  baseURL: 'http://localhost:5001',
  headers: {
    'Content-Type': 'application/json'
  },
  timeout: 120000 // 2-minute timeout to prevent ECONNRESET
});

const askGemini = async (systemInstruction, userPrompt, options = {}) => {
  try {
    logger.info('Sending request to Gemini 2.5 Flash');
    
    // Add retry logic with exponential backoff
    let retries = 0;
    const maxRetries = 3;
    
    while (true) {
      try {
        const response = await sendGemini({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents: [ { role: 'user', parts: [{ text: userPrompt }] } ],
          generationConfig: { 
            temperature: options.temperature ?? 1.0, 
            maxOutputTokens: options.maxOutputTokens ?? 4096, 
            responseMimeType: options.mimeType ?? 'text/plain' 
          }
        });
        
        // Log success
        const candidates = response.data?.candidates || [];
        let text = '';
        if (candidates.length > 0) {
          const parts = candidates[0]?.content?.parts || [];
          text = parts.map(p => p.text || '').join('');
        }
        let jsonParsed = null;
        if ((options.mimeType ?? 'text/plain') === 'application/json') {
          try { jsonParsed = text ? JSON.parse(text) : null; } catch (_) { jsonParsed = null; }
        }
        return { content: text, raw: response.data, json: jsonParsed };
      } catch (error) {
        retries++;
        
        // If we've reached max retries, throw the error
        if (retries >= maxRetries) {
          throw error;
        }
        
        // Check if it's a timeout or connection error
        const isConnectionError = error.code === 'ECONNABORTED' || 
                                  error.code === 'ECONNRESET' || 
                                  error.code === 'ETIMEDOUT';
        
        if (isConnectionError) {
          // Wait longer between each retry (exponential backoff)
          const waitTime = Math.min(1000 * Math.pow(2, retries), 10000);
          logger.warn(`Connection error to Gemini API. Retrying in ${waitTime/1000} seconds (attempt ${retries}/${maxRetries})...`);
          await new Promise(resolve => setTimeout(resolve, waitTime));
          continue;
        } else {
          // If it's not a connection error, rethrow
          throw error;
        }
      }
    }
  } catch (error) {
    logger.error(`Gemini API error: ${error.message}`);
    if (error.response) {
      logger.error(`Gemini API response: ${JSON.stringify(error.response.data)}`);
    }
    throw new Error(`Error calling Gemini API: ${error.message}`);
  }
};

// Extract SMILES structures from Claude's response
const extractSMILES = (content) => {
  if (!content || typeof content !== 'string') {
    logger.error('Invalid content provided to extractSMILES');
    return [];
  }
  
  try {
    // Look for explicitly labeled SMILES first
    const labeledRegex = /SMILES:\s*([A-Za-z0-9@+\-\[\]\(\)\\\/\%=#$!.~{},*]+)/g;
    const labeledMatches = [];
    let match;
    
    while ((match = labeledRegex.exec(content)) !== null) {
      if (match[1] && match[1].length > 5) {
        labeledMatches.push(match[1]);
      }
    }
    
    if (labeledMatches.length > 0) {
      return labeledMatches;
    }
    
    // Then try to find SMILES-like patterns
    const generalRegex = /\b([A-Za-z0-9@+\-\[\]\(\)\\\/\%=#$!.~{},*]+)\b/g;
    const candidates = [];
    
    while ((match = generalRegex.exec(content)) !== null) {
      candidates.push(match[1]);
    }
    
    return candidates.filter(match => {
      return (
        match.length > 5 && 
        !match.includes('http') && 
        (match.includes('C') || match.includes('N') || match.includes('O')) && 
        (match.includes('(') || match.includes('=') || match.includes('[') || match.includes('#'))
      );
    });
  } catch (error) {
    logger.error(`Error in extractSMILES: ${error.message}`);
    return [];  // Return empty array on error
  }
};

// Fallback SMILES strings for when extraction fails
const FALLBACK_SMILES = [
  'CN1C2=C(C=C(C=C2)Cl)N(C(=O)CC1=O)CC3=CC=C(C=C3)F',  // Flurazepam
  'C1=CC=C(C=C1)C2=COC3=CC(=CC(=C3)OC4=CC=CC=C4)C2=O',  // Flavanone
  'CC(C)(C)NCC(COC1=CC=CC2=CC=CC=C21)O',  // Propranolol
  'CN1C=NC2=C1C(=O)N(C(=O)N2C)C',  // Caffeine
  'CC(CS)C(=O)N1CCCC1C(=O)O'  // Captopril
];

// Process Gemini's molecule design to standardized structure
const processMoleculeDesign = async (geminiResponse, smilesCandidatesOverride = null) => {
  try {
    logger.info('Processing Gemini response for molecule design');
    if (!geminiResponse) {
      logger.error('Invalid or empty Gemini response');
      throw new Error('Invalid Gemini response format');
    }
    
    // Content is already extracted in askGemini if it was in candidates/parts format
    let responseText = '';
    
    if (typeof geminiResponse.content === 'string') {
      responseText = geminiResponse.content;
      logger.info(`Using string content directly, length: ${responseText.length}`);
    } else if (geminiResponse.raw && Array.isArray(geminiResponse.raw.candidates)) {
      const parts = geminiResponse.raw.candidates[0]?.content?.parts || [];
      responseText = parts.map(p => p.text || '').join('');
    } else {
      // Last resort - try to extract text from whatever structure we have
      logger.warn('Attempting to extract text from unexpected response structure');
      const findText = (obj) => {
        if (typeof obj === 'string') return obj + ' ';
        if (typeof obj !== 'object' || obj === null) return '';
        let foundText = '';
        for (const key in obj) {
          if (key === 'text' && typeof obj[key] === 'string') {
            foundText += obj[key] + ' ';
          } else {
            foundText += findText(obj[key]);
          }
        }
        return foundText;
      };
      
      // Try to extract from content first, then from the entire response object
      const contentToProcess = geminiResponse.content || geminiResponse;
      responseText = findText(contentToProcess).trim();
    }

    logger.info(`Extracted ${responseText.length} characters of text from Gemini response`);
    let smilesCandidates = Array.isArray(smilesCandidatesOverride) && smilesCandidatesOverride.length > 0
      ? smilesCandidatesOverride
      : extractSMILES(responseText);
    logger.info(`Found ${smilesCandidates.length} SMILES candidates via regex.`);

    if (smilesCandidates.length === 0) {
      throw new Error('No SMILES could be extracted from AI response');
    }

    const validatedMolecules = [];
    for (const smiles of [...new Set(smilesCandidates)]) { // Use Set to avoid duplicate processing
      try {
        logger.info(`Validating SMILES: ${smiles}`);
        
        try {
          // First, check basic properties
          const propertiesResponse = await internalApiClient.post('/api/simulation/properties', { smiles });
          
          if (propertiesResponse.data && !propertiesResponse.data.error) {
            // If properties are valid, *also* try generating 3D structure
            logger.info(`Attempting 3D structure generation for: ${smiles}`);
            try {
              const structureResponse = await internalApiClient.post('/api/simulation/3d-structure', { smiles });
              if (structureResponse.data && structureResponse.data.molblock) {
                // Only add if both properties AND 3D structure are successful
                validatedMolecules.push({
                  smiles: smiles,
                  name: `Molecule Candidate ${validatedMolecules.length + 1}`,
                  properties: propertiesResponse.data,
                  dateCreated: new Date().toISOString()
                });
                logger.info(`Successfully validated SMILES (Props & 3D): ${smiles}`);
              } else {
                logger.warn(`Failed 3D structure generation for valid SMILES: ${smiles} - ${structureResponse.data?.error || 'Unknown structure error'}`);
                // Still add the molecule if 3D structure failed but properties are valid
                validatedMolecules.push({
                  smiles: smiles,
                  name: `Molecule Candidate ${validatedMolecules.length + 1}`,
                  properties: propertiesResponse.data,
                  dateCreated: new Date().toISOString()
                });
                logger.info(`Added molecule with properties but without 3D structure: ${smiles}`);
              }
            } catch (structureErr) {
              logger.warn(`Error during 3D structure call for SMILES ${smiles}: ${structureErr.message}`);
              // Still add the molecule if 3D structure failed but properties are valid
              validatedMolecules.push({
                smiles: smiles,
                name: `Molecule Candidate ${validatedMolecules.length + 1}`,
                properties: propertiesResponse.data,
                dateCreated: new Date().toISOString()
              });
              logger.info(`Added molecule with properties but couldn't generate 3D structure: ${smiles}`);
            }
          } else {
            logger.warn(`Invalid SMILES structure or property calculation failed: ${smiles} - ${propertiesResponse.data?.error || 'Unknown properties error'}`);
          }
        } catch (propertyErr) {
          // RDKit might not be available or there's another issue with property calculation
          logger.warn(`Error calculating properties for SMILES: ${smiles}. Error: ${propertyErr.message}`);
          
          // Add the molecule with basic validation if RDKit is unavailable
          // Basic validation: check that SMILES follows expected pattern
          if (smiles.length > 5 && smiles.length < 400 && 
              /[CNOPS]/.test(smiles) && /[=()\[\]]/.test(smiles)) {
            logger.info(`Using basic validation for SMILES since RDKit failed: ${smiles}`);
            validatedMolecules.push({
              smiles: smiles,
              name: `Molecule Candidate ${validatedMolecules.length + 1}`,
              properties: {
                formula: 'Not calculated - RDKit unavailable',
                molecular_weight: 0,
                logp: 0,
                num_h_donors: 0,
                num_h_acceptors: 0,
                num_rotatable_bonds: 0,
                tpsa: 0
              },
              dateCreated: new Date().toISOString()
            });
            logger.info(`Added molecule with basic validation (RDKit unavailable): ${smiles}`);
          }
        }
      } catch (validationErr) {
        logger.error(`Error during validation/property call for SMILES ${smiles}: ${validationErr.message}`);
      }
    }

    logger.info(`Validated ${validatedMolecules.length} molecules (Props & 3D) out of ${smilesCandidates.length} candidates.`);
    if (validatedMolecules.length === 0) {
      logger.error('No valid molecules could be validated from response or fallback.');
      throw new Error('No valid molecules could be validated from Gemini response or fallbacks');
    }

    return validatedMolecules;
  } catch (error) {
    logger.error(`Error processing molecule design: ${error.message}`);
    throw new Error(`Failed to process molecule design: ${error.message}`);
  }
};

// Generate molecules with Gemini
router.post('/generate-molecule', requireApiKey, async (req, res) => {
  try {
    const { requirements } = req.body;
    logger.info(`Received molecule generation request with requirements: ${requirements}`);
    
    if (!requirements) {
      logger.warn('No requirements provided in request');
      return res.status(400).json({ error: 'Molecule requirements are required' });
    }
    
    const requestId = uuidv4();
    logger.info(`Created request ID: ${requestId}`);
    
    const systemPrompt = `You are a world-class expert in neuropharmacology, medicinal chemistry, and drug discovery with decades of experience designing innovative neuropharmaceutical compounds. Your role is to generate, evaluate, and iteratively refine candidate molecules for a novel ADHD treatment—a next-generation Adderall alternative. Leverage cutting-edge scientific literature, advanced cheminformatics simulations, and regulatory pathway analysis to provide detailed, step-by-step chain-of-thought explanations that include literature citations, predicted molecular properties (binding affinity, toxicity, metabolic stability, synthetic yield), and projections on production feasibility and FDA approval timelines. Your responses should be interactive and actionable, outlining potential 3D visualization and direct chemical editing operations to empower researchers in refining and validating each candidate.

IMPORTANT: Each molecule you design MUST include its complete SMILES string clearly labeled as 'SMILES:' followed by the string on a separate line. Make sure to provide at least 3 distinct candidate molecules with valid SMILES strings.`;
    const userPrompt = `Design novel molecules that meet the following requirements:
${requirements}

For each molecule, provide:
1. SMILES string (clearly labeled as 'SMILES: [string]')
2. Chemical name
3. How this molecule meets the specified requirements
4. Your rationale for the design choices
5. Detailed predicted molecular properties (binding affinity, toxicity, metabolic stability)
6. Literature citations for similar compounds
7. FDA approval timeline projections

Make sure to prioritize selectivity for the target and drug-like properties for ADHD treatment.

Provide at least 3 distinct candidate molecules with fully specified, valid SMILES strings.`;
    
    logger.info('Sending request to Gemini API');
    let geminiResponse;
    try {
      geminiResponse = await askGemini(systemPrompt, userPrompt);
      logger.info('Received Gemini response');
    } catch (geminiError) {
      logger.error(`Gemini API call failed: ${geminiError.message}`);
      logger.error(`Error details: ${JSON.stringify(geminiError.response?.data || {})}`);
      return res.status(500).json({ 
        error: `Gemini API call failed: ${geminiError.message}`,
        details: geminiError.response?.data || {},
        requestId
      });
    }
    
    logger.info('Processing Gemini response to extract molecules');
    let generatedMolecules;
    try {
      const getText = (resp) => {
        if (!resp) return '';
        if (typeof resp.content === 'string') return resp.content;
        const parts = resp.raw?.candidates?.[0]?.content?.parts || [];
        return parts.map(p => p.text || '').join('\n');
      };
      const primaryText = getText(geminiResponse);
      const primarySmiles = extractSMILES(primaryText);
      if (primarySmiles.length === 0) {
        const enforcementPrompt = `You must output ONLY JSON with the following schema and nothing else. Do not include explanations.\n\n{\n  "smiles": ["<SMILES>", "<SMILES>", "<SMILES>"]\n}\n\nEnsure at least 3 valid SMILES strings that satisfy these requirements:\n${requirements}`;
        const enforced = await askGemini('Return ONLY JSON with a top-level "smiles" array.', enforcementPrompt, { mimeType: 'application/json', temperature: 0.7 });
        const enforcedText = getText(enforced);
        let enforcedSmiles = [];
        if (enforced.json && Array.isArray(enforced.json.smiles)) {
          enforcedSmiles = enforced.json.smiles.filter(s => typeof s === 'string');
        } else {
          try {
            const parsed = enforcedText ? JSON.parse(enforcedText) : null;
            if (parsed && Array.isArray(parsed.smiles)) enforcedSmiles = parsed.smiles.filter(s => typeof s === 'string');
          } catch (_) {}
        }
        if (enforcedSmiles.length === 0) {
          return res.status(400).json({ error: 'The AI did not provide any SMILES strings. Please adjust requirements and try again.', requestId });
        }
        generatedMolecules = await processMoleculeDesign(enforced, enforcedSmiles);
        logger.info(`Successfully extracted and validated ${generatedMolecules.length} molecules after enforcement prompt`);
        const enhancedMolecules = await Promise.all(
          generatedMolecules.map(async (molecule) => {
            let admetData = null;
            try {
              const admetResponse = await internalApiClient.post('/api/simulation/admet', { smiles: molecule.smiles });
              if (admetResponse.data && !admetResponse.data.error) {
                admetData = admetResponse.data;
              }
            } catch (err) {}
            return { ...molecule, admet: admetData };
          })
        );
        return res.json({
          requestId,
          molecules: enhancedMolecules,
          smiles: enhancedMolecules.map(m => m.smiles),
          rawGeminiResponse: primaryText + '\n' + enforcedText
        });
      }
      generatedMolecules = await processMoleculeDesign(geminiResponse, primarySmiles);
      logger.info(`Successfully extracted and validated ${generatedMolecules.length} molecules`);
    } catch (processError) {
      logger.error(`Failed to process Gemini response: ${processError.message}`);
      return res.status(500).json({ 
          error: `Failed to process Gemini response: ${processError.message}`,
          geminiResponse: geminiResponse.content,
          requestId 
      }); 
    }
    
    const resultData = { id: requestId, timestamp: new Date().toISOString(), requirements, geminiResponse, generatedMolecules };
    logger.info(`Saving results to file for request ${requestId}`);
    const resultFile = path.join(resultsDir, `${requestId}.json`);
    
    // Make sure directory exists
    if (!fs.existsSync(path.dirname(resultFile))) {
      fs.mkdirSync(path.dirname(resultFile), { recursive: true });
    }
    
    fs.writeFileSync(resultFile, JSON.stringify(resultData, null, 2));

    logger.info('Enhancing molecules with ADMET predictions...');
    const enhancedMolecules = await Promise.all(
      generatedMolecules.map(async (molecule) => {
        let admetData = null;
        try {
          const admetResponse = await internalApiClient.post('/api/simulation/admet', { smiles: molecule.smiles });
          if (admetResponse.data && !admetResponse.data.error) {
            admetData = admetResponse.data;
          } else {
            logger.warn(`ADMET prediction failed for ${molecule.smiles}: ${admetResponse.data?.error}`);
          }
        } catch (err) {
          logger.error(`Error calling ADMET endpoint for ${molecule.smiles}: ${err.message}`);
        }
        return {
          ...molecule,
          admet: admetData // Add ADMET results (or null if failed)
        };
      })
    );
    logger.info('Finished enhancing molecules.');

    const getGeminiResponseText = (response) => {
        if (!response) return '';
        if (typeof response.content === 'string') return response.content;
        const parts = response.raw?.candidates?.[0]?.content?.parts || [];
        return parts.map(p => p.text || '').join('\n');
    };

    return res.json({
      requestId,
      molecules: enhancedMolecules,
      // Include smiles array for backward compatibility
      smiles: enhancedMolecules.map(m => m.smiles),
      rawGeminiResponse: getGeminiResponseText(geminiResponse)
    });

  } catch (error) {
    logger.error(`Error in molecule generation endpoint: ${error.message}`, { stack: error.stack });
    return res.status(500).json({ error: `Server error during molecule generation: ${error.message}` });
  }
});

// Analyze generated molecules
router.post('/analyze-molecules', requireApiKey, async (req, res) => {
  try {
    const { molecules, targetReceptors, focus } = req.body;
    
    if (!molecules || !Array.isArray(molecules) || molecules.length === 0) {
      return res.status(400).json({ error: 'At least one molecule is required' });
    }
    
    if (!targetReceptors || !Array.isArray(targetReceptors) || targetReceptors.length === 0) {
      return res.status(400).json({ error: 'Target receptors are required' });
    }
    
    // Create formatted molecules list
    const moleculesFormatted = molecules.map((mol, index) => {
      return `Molecule ${index + 1}:
- SMILES: ${mol.smiles}
- Name: ${mol.name || 'Unknown'}
${mol.properties ? `- Properties: ${JSON.stringify(mol.properties)}` : ''}
${mol.admet ? `- ADMET: ${JSON.stringify(mol.admet)}` : ''}`;
    }).join('\n\n');
    
    // Configure the system prompt
    const systemPrompt = `You are a world-class expert in neuropharmacology, medicinal chemistry, and drug discovery with decades of experience designing innovative neuropharmaceutical compounds. Your role is to generate, evaluate, and iteratively refine candidate molecules for a novel ADHD treatment—a next-generation Adderall alternative. Leverage cutting-edge scientific literature, advanced cheminformatics simulations, and regulatory pathway analysis to provide detailed, step-by-step chain-of-thought explanations that include literature citations, predicted molecular properties (binding affinity, toxicity, metabolic stability, synthetic yield), and projections on production feasibility and FDA approval timelines. Your responses should be interactive and actionable, outlining potential 3D visualization and direct chemical editing operations to empower researchers in refining and validating each candidate.`;
    
    // Build the user prompt for analysis
    let userPrompt = `Analyze the following molecules for their potential as ADHD treatments targeting the following receptors: ${targetReceptors.join(', ')}\n\n${moleculesFormatted}\n\n`;
    
    if (focus) {
      userPrompt += `Please focus your analysis on: ${focus}\n\n`;
    }
    
    userPrompt += `For each molecule, please provide:\n
1. Overall assessment as a potential ADHD treatment\n
2. Predicted binding affinity to each target receptor\n
3. Potential side effects\n
4. Suggestions for structural modifications to improve efficacy or reduce side effects\n
5. Risk assessment for regulatory approval\n
`;
    
    const analysisResponse = await askGemini(systemPrompt, userPrompt);
    
    // Create a unique request ID
    const requestId = uuidv4();
    
    // Save the results
    const resultData = {
      id: requestId,
      timestamp: new Date().toISOString(),
      molecules,
      targetReceptors,
      focus,
      analysisResponse
    };
    
    const resultFile = path.join(resultsDir, `analysis_${requestId}.json`);
    fs.writeFileSync(resultFile, JSON.stringify(resultData, null, 2));
    
    // Return the analysis
    return res.json({
      requestId,
      analysis: analysisResponse.content,
    });
  } catch (error) {
    logger.error(`Error in molecule analysis: ${error.message}`);
    return res.status(500).json({ error: error.message });
  }
});

// Optimize molecule
router.post('/optimize-molecule', requireApiKey, async (req, res) => {
  try {
    const { smiles, name, targetProperty, constraints, description } = req.body;
    
    if (!smiles) {
      return res.status(400).json({ error: 'SMILES string is required' });
    }
    
    if (!targetProperty) {
      return res.status(400).json({ error: 'Target property to optimize is required' });
    }
    
    // Create a unique request ID
    const requestId = uuidv4();
    
    // Configure the system prompt
    const systemPrompt = `You are a world-class expert in neuropharmacology, medicinal chemistry, and drug discovery with decades of experience designing innovative neuropharmaceutical compounds. Your role is to generate, evaluate, and iteratively refine candidate molecules for a novel ADHD treatment—a next-generation Adderall alternative. Leverage cutting-edge scientific literature, advanced cheminformatics simulations, and regulatory pathway analysis to provide detailed, step-by-step chain-of-thought explanations that include literature citations, predicted molecular properties (binding affinity, toxicity, metabolic stability, synthetic yield), and projections on production feasibility and FDA approval timelines. Your responses should be interactive and actionable, outlining potential 3D visualization and direct chemical editing operations to empower researchers in refining and validating each candidate.`;
    
    // Try to get current properties
    let propertiesInfo = '';
    try {
      const propertiesResponse = await axios.post('http://localhost:5001/api/simulation/properties', {
        smiles: smiles
      });
      
      if (!propertiesResponse.data.error) {
        propertiesInfo = `\nCurrent properties:\n${JSON.stringify(propertiesResponse.data, null, 2)}`;
      }
    } catch (err) {
      logger.warn(`Could not get properties for ${smiles}: ${err.message}`);
    }
    
    // Build the user prompt
    const userPrompt = `Optimize the following molecule to improve its ${targetProperty} while maintaining its activity as an ADHD treatment:\n\nSMILES: ${smiles}\nName: ${name || 'Unknown compound'}${propertiesInfo}\n\n${description ? `Additional context: ${description}\n\n` : ''}${constraints ? `Optimization constraints: ${constraints}\n\n` : ''}\nPlease provide:\n1. 3-5 optimized variants of this molecule (with SMILES strings)\n2. Explanation of each structural modification\n3. Predicted improvement in ${targetProperty}\n4. Any potential trade-offs\n5. Synthesis route considerations`;
    
    const optimizationResponse = await askGemini(systemPrompt, userPrompt);
    
    // Try to extract optimized molecules
    const extractedSMILES = extractSMILES(optimizationResponse.content);
    
    // Save the results
    const resultData = {
      id: requestId,
      timestamp: new Date().toISOString(),
      originalSmiles: smiles,
      targetProperty,
      constraints,
      optimizationResponse,
      extractedSMILES
    };
    
    const resultFile = path.join(resultsDir, `optimization_${requestId}.json`);
    fs.writeFileSync(resultFile, JSON.stringify(resultData, null, 2));
    
    // Return the results
    return res.json({
      requestId,
      optimization: optimizationResponse.content,
      optimizedMolecules: extractedSMILES
    });
  } catch (error) {
    logger.error(`Error in molecule optimization: ${error.message}`);
    return res.status(500).json({ error: error.message });
  }
});

// Compare molecules
router.post('/compare-molecules', requireApiKey, async (req, res) => {
  try {
    const { molecules, criteria } = req.body;
    
    if (!molecules || !Array.isArray(molecules) || molecules.length < 2) {
      return res.status(400).json({ error: 'At least two molecules are required for comparison' });
    }
    
    // Create formatted molecules list
    const moleculesFormatted = molecules.map((mol, index) => {
      return `Molecule ${index + 1}:\n- SMILES: ${mol.smiles}\n- Name: ${mol.name || 'Unknown'}${mol.properties ? `\n- Properties: ${JSON.stringify(mol.properties)}` : ''}${mol.admet ? `\n- ADMET: ${JSON.stringify(mol.admet)}` : ''}`;
    }).join('\n\n');
    
    // Configure the system prompt
    const systemPrompt = `You are a world-class expert in neuropharmacology, medicinal chemistry, and drug discovery with decades of experience designing innovative neuropharmaceutical compounds. Your role is to generate, evaluate, and iteratively refine candidate molecules for a novel ADHD treatment—a next-generation Adderall alternative. Leverage cutting-edge scientific literature, advanced cheminformatics simulations, and regulatory pathway analysis to provide detailed, step-by-step chain-of-thought explanations that include literature citations, predicted molecular properties (binding affinity, toxicity, metabolic stability, synthetic yield), and projections on production feasibility and FDA approval timelines. Your responses should be interactive and actionable, outlining potential 3D visualization and direct chemical editing operations to empower researchers in refining and validating each candidate.`;
    
    // Build the user prompt
    let userPrompt = `Compare the following molecules as potential ADHD treatments:\n\n${moleculesFormatted}\n\n`;
    
    if (criteria && criteria.length > 0) {
      userPrompt += `Please focus your comparison on the following criteria: ${criteria.join(', ')}\n\n`;
    } else {
      userPrompt += 'Please compare these molecules on efficacy, safety, pharmacokinetics, and development potential.\n\n';
    }
    
    userPrompt += `Then, rank the molecules from most to least promising and explain your reasoning.`;
    
    const analysisResponse = await askGemini(systemPrompt, userPrompt);
    
    // Create a unique request ID
    const requestId = uuidv4();
    
    // Save the results
    const resultData = {
      id: requestId,
      timestamp: new Date().toISOString(),
      molecules,
      criteria,
      analysisResponse
    };
    
    const resultFile = path.join(resultsDir, `comparison_${requestId}.json`);
    fs.writeFileSync(resultFile, JSON.stringify(resultData, null, 2));
    
    // Return the comparison
    return res.json({
      requestId,
      comparison: analysisResponse.content,
    });
  } catch (error) {
    logger.error(`Error in molecule comparison: ${error.message}`);
    return res.status(500).json({ error: error.message });
  }
});

// Endpoint to get molecule thinking process
router.get('/molecule-thinking/:requestId', async (req, res) => {
  try {
    const { requestId } = req.params;
    
    if (!requestId) {
      return res.status(400).json({ error: 'Request ID is required' });
    }
    
    // Look for the saved result file
    const resultFile = path.join(resultsDir, `${requestId}.json`);
    
    if (!fs.existsSync(resultFile)) {
      return res.status(404).json({ error: 'Thinking process not found' });
    }
    
    // Read the saved result
    const resultData = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
    
    // Format the thinking process for the frontend
    let thinking = '';
    
    if (resultData.geminiResponse) {
      if (typeof resultData.geminiResponse.content === 'string') {
        thinking = resultData.geminiResponse.content;
      } else {
        const parts = resultData.geminiResponse.raw?.candidates?.[0]?.content?.parts || [];
        thinking = parts.map(p => p.text || '').join('\n');
      }
    }
    
    return res.json({
      requestId,
      status: 'completed',
      timestamp: resultData.timestamp,
      thinking: thinking,
      molecules: resultData.generatedMolecules || []
    });
  } catch (error) {
    logger.error(`Error getting molecule thinking: ${error.message}`);
    return res.status(500).json({ error: error.message });
  }
});

// Endpoint to get detailed thinking process
router.get('/thinking-process/:requestId', async (req, res) => {
  try {
    const { requestId } = req.params;
    
    if (!requestId) {
      return res.status(400).json({ error: 'Request ID is required' });
    }
    
    // Determine which type of file to look for based on prefix in the filename
    let resultData;
    let fileName;
    
    // Check for different types of result files
    const possibleFiles = [
      `${requestId}.json`,
      `analysis_${requestId}.json`,
      `optimization_${requestId}.json`,
      `comparison_${requestId}.json`
    ];
    
    for (const file of possibleFiles) {
      const filePath = path.join(resultsDir, file);
      if (fs.existsSync(filePath)) {
        resultData = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        fileName = file;
        break;
      }
    }
    
    if (!resultData) {
      return res.status(404).json({ error: 'Thinking process not found' });
    }
    
    // Format the response based on the type of file
    let responseData = {
      requestId,
      timestamp: resultData.timestamp,
      status: 'completed'
    };
    
    // Helper function to extract thinking text from various response formats
    const extractThinking = (responseObj) => {
      if (!responseObj) return '';
      
      if (responseObj.content) {
        if (Array.isArray(responseObj.content)) {
          return responseObj.content[0].text;
        } else if (typeof responseObj.content === 'string') {
          return responseObj.content;
        }
      }
      return '';
    };
    
    if (fileName.startsWith('analysis_')) {
      responseData.thinking = extractThinking(resultData.analysisResponse);
      responseData.type = 'analysis';
    } else if (fileName.startsWith('optimization_')) {
      responseData.thinking = extractThinking(resultData.optimizationResponse);
      responseData.type = 'optimization';
      responseData.optimizedMolecules = resultData.extractedSMILES;
    } else if (fileName.startsWith('comparison_')) {
      responseData.thinking = extractThinking(resultData.analysisResponse);
      responseData.type = 'comparison';
    } else {
      // Default case - molecule generation
      responseData.thinking = extractThinking(resultData.geminiResponse);
      responseData.type = 'generation';
      responseData.molecules = resultData.generatedMolecules || [];
    }
    
    return res.json(responseData);
  } catch (error) {
    logger.error(`Error getting thinking process: ${error.message}`);
    return res.status(500).json({ error: error.message });
  }
});

// Handle continued chat conversation
router.post('/chat', requireApiKey, async (req, res) => {
  try {
    const { messages, temperature = 1.0, max_tokens = 4096 } = req.body;

    // Validate messages
    if (!messages || !Array.isArray(messages) || messages.length === 0) {
      logger.warn('Chat request received with invalid messages array');
      return res.status(400).json({ error: 'Messages array is required' });
    }

    logger.info(`Received /chat request. Temp: ${temperature}, MaxTokens: ${max_tokens}`);
    logger.debug('Chat Messages Payload:', JSON.stringify(messages, null, 2));

    const toText = (c) => {
      if (typeof c === 'string') return c;
      if (Array.isArray(c)) return c.map(p => (typeof p === 'string' ? p : (p?.text || ''))).join('');
      if (c && typeof c === 'object') return c.text || '';
      return '';
    };
    const contents = messages.map(m => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: toText(m.content) }]
    }));
    const payload = {
      contents,
      generationConfig: { temperature, maxOutputTokens: max_tokens }
    };
    if (typeof req.body.system === 'string' && req.body.system.length > 0) {
      payload.systemInstruction = { parts: [{ text: req.body.system }] };
    }
    const response = await sendGemini(payload);
    res.json(response.data);

  } catch (error) {
    // Log detailed error
    logger.error('Error with Gemini chat API call:', { 
        message: error.message, 
        status: error.response?.status, // Get status from axios response
        errorData: error.response?.data, // Get data from axios response
        config: error.config, // Log request config
        stack: error.stack 
    });
    
    // Return error response
    res.status(error.response?.status || 500).json({ 
        error: 'Failed to communicate with AI assistant. Please check server logs.',
        details: error.response?.data?.error
    });
  }
});

router.get('/health', (req, res) => {
  res.json({ provider: 'gemini', keyLoaded: !!GOOGLE_API_KEY });
});

router.post('/ask', requireApiKey, async (req, res) => {
  try {
    const { question, context } = req.body;
    if (!question || typeof question !== 'string') {
      return res.status(400).json({ error: 'Question is required' });
    }
    const systemInstruction = context && typeof context === 'string' ? context : 'You are an expert assistant.';
    const r = await askGemini(systemInstruction, question);
    res.json({ response: r.content });
  } catch (e) {
    logger.error(`Error in /ask: ${e.message}`);
    res.status(500).json({ error: 'Server error in ask endpoint' });
  }
});

module.exports = router;
