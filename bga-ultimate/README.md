# Breaking Good

A neuropharmacology drug discovery platform for designing, simulating, and analyzing candidate therapeutics with a focus on personalization and safety.

## Overview

Breaking Good integrates robust cheminformatics (RDKit), AI-powered molecular design (Gemini 2.5 Flash), and collaborative tooling. It supports end‑to‑end workflows: requirements → AI generation → validation (properties, ADMET, 3D) → visualization → storage and analysis.

## Features

- **AI-Powered Molecule Design**: Uses Gemini 2.5 Flash to generate candidate molecules from natural language requirements; enforces structured JSON SMILES output when needed
- **3D Structure Generation**: RDKit ETKDGv3 multi‑conformer embedding with MMFF/UFF optimization; returns `molblock`, `pdb_block`, or `xyz_block`
- **3D Visualization**: Interactive viewer with 3Dmol.js supporting multiple formats and styling controls
- **Simulations**: Molecular descriptors (MW, LogP, HBA/HBD, TPSA), ADMET prediction, docking, similarity search
- **Workflow & Collaboration**: Molecule storage, editing, comparison tools, and collaboration endpoints
- **Regulatory Analysis**: Narrative analysis conditioned on properties and ADMET (AI‑assisted)

## Prerequisites

- Node.js (v16+ recommended)
- Python (3.8+) via conda with RDKit installed
- Google Generative Language API key (`GOOGLE_API_KEY`) for Gemini

## Installation

### Backend Setup

1. Clone the repository:
   ```
   git clone https://github.com/yourusername/breaking-good.git
   cd breaking-good/backend
   ```

2. Install dependencies:
   ```
   npm install
   ```

3. Create a `.env` file in the backend directory with the following variables:
  ```
  PORT=5001
  GOOGLE_API_KEY=your_gemini_api_key
  PYTHON_BIN=/absolute/path/to/conda/envs/rdkit/bin/python
  JWT_SECRET=your_secret_key_for_jwt
  ```

4. Install Python dependencies:
   ```
   pip install -r requirements.txt
   ```

### Frontend Setup

1. Navigate to the frontend directory:
   ```
   cd ../frontend
   ```

2. Install dependencies:
   ```
   npm install
   ```

## Running the Platform

### Development Mode

1. Start the backend server:
  ```
  cd backend
  npm run dev
  ```

2. In a separate terminal, start the frontend development server:
  ```
  cd frontend
  PORT=3001 ./node_modules/.bin/react-scripts start
  ```

3. Open your browser and navigate to `http://localhost:3001`

### Production Mode

1. Build the frontend:
  ```
  cd frontend
  npm run build
  ```

2. Start the backend server:
   ```
   cd backend
   npm start
   ```

3. Access the application at `http://localhost:5001`

## User Guide

### Getting Started

1. Create an account or log in with the default admin credentials:
   - Username: admin
   - Password: admin123

2. Navigate to the Molecule Designer to start creating new molecular designs

### Using AI-Powered Molecule Design

1. Navigate to the "AI Designer" tab
2. Enter your design requirements, specifying target receptors and constraints
3. Click "Generate with AI" to generate novel molecular designs (Gemini)
4. Review the results and thinking process; molecules are validated via RDKit descriptors, ADMET, and 3D generation
5. Save promising molecules for further analysis

### Running Simulations

1. Select a molecule from your saved collection
2. Click the simulation icon to configure simulation parameters
3. Choose between docking, molecular dynamics, or ADMET prediction
4. Review simulation results and make data-driven refinements

### Collaboration

1. Create a new project from the Projects section
2. Add team members to collaborate
3. Share molecules, comments, and simulation results
4. Track all changes through the activity feed

## API Documentation

The backend provides a comprehensive REST API:

- `/api/auth`: Authentication and user management
- `/api/ai`: Gemini AI integration for molecule generation 
- `/api/drug-design`: Molecular design and analysis
- `/api/simulation`: Computational chemistry simulations
- `/api/chemical-data`: ChEMBL database integration
- `/api/literature`: PubMed search and analysis
- `/api/regulatory`: Regulatory pathway analysis
- `/api/collaboration`: Project management and team collaboration

### Key Endpoints

- `POST /api/ai/generate-molecule`
  - Request: `{ requirements: string }`
  - Behavior: Obtains AI output; if SMILES missing, re‑prompts with strict JSON‑only schema and parses `smiles[]`
  - Response: `{ requestId, molecules: [...], smiles: [...], rawGeminiResponse }`

- `POST /api/drug-design/generate`
  - Request: `{ requirements, targetReceptor? }`
  - Calls AI generator; optionally runs analysis for provided receptor; degrades gracefully if analysis fails

- `POST /api/simulation/3d-structure`
  - Request: `{ smiles }`
  - Response: `{ id, molblock, pdb_block?, xyz_block? }`

- `POST /api/simulation/properties` → RDKit descriptors
- `POST /api/simulation/admet` → ADMET profiling

## Technologies Used

- **Frontend**: React, Material‑UI, 3Dmol.js
- **Backend**: Node.js, Express
- **AI**: Gemini 2.5 Flash (Google Generative Language API)
- **Cheminformatics**: RDKit (via conda Python)
- **Authentication**: JWT
- **Database**: File-based JSON storage (production version would use MongoDB/PostgreSQL)
- **External APIs**: PubMed, ChEMBL

## License

This project is licensed under the MIT License - see the LICENSE file for details.

## Acknowledgments

- Google for the Generative Language API (Gemini)
- RDKit project for the cheminformatics toolkit
- 3Dmol.js for molecular visualization
- ChEMBL and PubMed for providing chemical and literature databases
