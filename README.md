# Breaking Good

A neuropharmacology drug discovery platform for designing, simulating, and analyzing candidate therapeutics with a focus on personalization and safety.

## Overview

Breaking Good integrates robust cheminformatics (RDKit), AI-powered molecular design (Gemini 2.5 Flash), and collaborative tooling. It supports end‑to‑end workflows: requirements → AI generation → validation (properties, ADMET, 3D) → visualization → storage and analysis.

## Project Structure

```
finalbga/
└── bga-ultimate/
    ├── backend/
    │   ├── api/
    │   │   ├── ai.js
    │   │   ├── auth.js
    │   │   ├── chemicalData.js
    │   │   ├── collaboration.js
    │   │   ├── drugDesign.js
    │   │   ├── literature.js
    │   │   ├── regulatory.js
    │   │   ├── similarity.js
    │   │   └── simulation.js
    │   ├── routes/
    │   │   └── molecule.js
    │   ├── utils/
    │   │   ├── rdkit/
    │   │   │   ├── admet_prediction.py
    │   │   │   ├── descriptors.py
    │   │   │   ├── format_converter.py
    │   │   │   ├── molecular_docking.py
    │   │   │   ├── molecular_properties.py
    │   │   │   ├── molecule_operations.py
    │   │   │   ├── similarity_search.py
    │   │   │   └── structure_generation.py
    │   │   ├── etl.js
    │   │   ├── logger.js
    │   │   ├── production.js
    │   │   └── regulatory.js
    │   ├── index.js
    │   ├── package.json
    │   ├── requirements.txt
    │   └── nodemon.json
    ├── frontend/
    │   ├── public/
    │   │   └── index.html
    │   ├── src/
    │   │   ├── components/
    │   │   │   ├── MoleculeDesigner.js
    │   │   │   ├── SimulationPanel.js
    │   │   │   ├── Simulations.js
    │   │   │   ├── MoleculeViewer3DImproved.js
    │   │   │   ├── AdmetRadarChart.js
    │   │   │   └── ...
    │   │   ├── services/
    │   │   │   └── api.js
    │   │   ├── App.js
    │   │   └── index.js
    │   └── package.json
    ├── src/
    │   └── socket.ts
    ├── README.md
    └── package.json
```

## How It Works

- **Route mounting**: API routes are mounted under `/api` in `backend/index.js:34-43`.
- **Frontend API base**: Axios uses `baseURL='/api'` (override via `REACT_APP_API_URL`) in `frontend/src/services/api.js:4-9`.
- **Simulation endpoints**: RDKit-backed routes include properties (`backend/api/simulation.js:67-115`), ADMET (`backend/api/simulation.js:118-143`), 3D structure (`backend/api/simulation.js:358-395`), docking, similarity, convert, compare, and MD.
- **3D visualization**: `MoleculeViewer3DImproved.js` renders returned `molblock`/`pdb_block`/`xyz_block` via 3Dmol.js.
- **ADMET UI mapping**: `SimulationPanel.js` and `AdmetRadarChart.js` consume nested fields from the backend’s `admet` payload.

## Features

- AI molecule design with Gemini 2.5 Flash
- 3D structure generation (ETKDGv3, MMFF/UFF)
- Descriptors: MW, LogP, HBA/HBD, TPSA
- ADMET profiling and visualization
- Docking and similarity search
- Collaboration, storage, and regulatory analysis

## Prerequisites

- Node.js (v16+ recommended)
- Python (3.8+) via conda with RDKit installed
- Google Generative Language API key (`GOOGLE_API_KEY`)

## Installation

### Backend

1. Install dependencies
   ```
   cd finalbga/bga-ultimate/backend
   npm install
   ```

2. Environment
   ```
   PORT=5001
   GOOGLE_API_KEY=your_gemini_api_key
   PYTHON_BIN=/absolute/path/to/conda/envs/rdkit/bin/python
   JWT_SECRET=your_secret_key_for_jwt
   ```

3. Python deps
   ```
   pip install -r requirements.txt
   ```

### Frontend

1. Install dependencies
   ```
   cd ../frontend
   npm install
   ```

## Running

### Development

1. Backend
   ```
   cd backend
   npm run dev
   ```

2. Frontend (macOS/Linux)
   ```
   cd ../frontend
   PORT=3001 ./node_modules/.bin/react-scripts start
   ```

3. Open `http://localhost:3001`

### Production

1. Build frontend
   ```
   cd frontend
   npm run build
   ```

2. Start backend
   ```
   cd ../backend
   npm start
   ```

3. Open `http://localhost:5001`

## API Quick Reference

- `POST /api/ai/generate-molecule` — AI molecule generation
- `POST /api/simulation/properties` — RDKit descriptors
- `POST /api/simulation/admet` — ADMET profiling
- `POST /api/simulation/3d-structure` — 3D generation
- `POST /api/simulation/docking` — Docking
- `POST /api/similarity/search` — Similarity search
- `GET /api/chemical-data/chembl` — ChEMBL queries
- `GET /api/literature/search` — PubMed/Crossref

## Technologies

- Frontend: React 17, Material‑UI, 3Dmol.js, Chart.js
- Backend: Node.js, Express, JWT, Helmet, Winston
- Cheminformatics: RDKit via Python
- AI: Gemini 2.5 Flash

## Notes

- Frontend proxy targets `http://localhost:5001` (`frontend/package.json`).
- Axios defaults to `/api`; set `REACT_APP_API_URL` to override.
