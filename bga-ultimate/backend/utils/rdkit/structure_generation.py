#!/usr/bin/env python
# -*- coding: utf-8 -*-

import sys
import json
from rdkit import Chem
from rdkit.Chem import AllChem
import numpy as np
import base64
from io import BytesIO

def generate_3d_structure(smiles):
    try:
        mol = Chem.MolFromSmiles(smiles)
        if mol is None:
            return {'error': 'Invalid SMILES string'}
        mol = Chem.AddHs(mol)

        # Try ETKDGv3 with multiple conformers
        params = AllChem.ETKDGv3()
        params.randomSeed = 42
        params.maxIterations = 2000
        params.numThreads = 0
        conf_ids = AllChem.EmbedMultipleConfs(mol, numConfs=20, params=params)

        # If embedding failed, try random coords embedding
        if not conf_ids:
            success = AllChem.EmbedMolecule(mol, useRandomCoords=True)
            if success == -1:
                # As a last resort, compute 2D then attempt embedding again
                try:
                    AllChem.Compute2DCoords(mol)
                    success = AllChem.EmbedMolecule(mol, useRandomCoords=True)
                except Exception:
                    success = -1
            if success == -1:
                return {'error': 'Failed to generate 3D coordinates'}
            conf_id = mol.GetConformer().GetId()

            # Optimize with MMFF if available, else UFF
            if AllChem.MMFFHasAllMoleculeParams(mol):
                AllChem.MMFFOptimizeMolecule(mol)
                try:
                    ff = AllChem.MMFFGetMoleculeForceField(mol, AllChem.MMFFGetMoleculeProperties(mol))
                    energy = ff.CalcEnergy()
                except Exception:
                    energy = None
            else:
                try:
                    AllChem.UFFOptimizeMolecule(mol)
                    ff = AllChem.UFFGetMoleculeForceField(mol)
                    energy = ff.CalcEnergy() if ff else None
                except Exception:
                    energy = None
        else:
            # Optimize all conformers; pick lowest energy using MMFF if available, else UFF
            energies = []
            if AllChem.MMFFHasAllMoleculeParams(mol):
                results = AllChem.MMFFOptimizeMoleculeConfs(mol)
                energies = [r[1] if r[1] is not None else 1e9 for r in results]
                best_idx = min(range(len(energies)), key=lambda i: energies[i])
                conf_id = conf_ids[best_idx]
                try:
                    ff = AllChem.MMFFGetMoleculeForceField(mol, AllChem.MMFFGetMoleculeProperties(mol), confId=conf_id)
                    energy = ff.CalcEnergy()
                except Exception:
                    energy = energies[best_idx]
            else:
                # Use UFF for conformer optimization
                for cid in conf_ids:
                    try:
                        AllChem.UFFOptimizeMolecule(mol, confId=cid)
                        ff = AllChem.UFFGetMoleculeForceField(mol, confId=cid)
                        e = ff.CalcEnergy() if ff else 1e9
                    except Exception:
                        e = 1e9
                    energies.append(e)
                best_idx = min(range(len(energies)), key=lambda i: energies[i])
                conf_id = conf_ids[best_idx]
                energy = energies[best_idx]

        conf = mol.GetConformer(conf_id)
        positions = []
        for i in range(mol.GetNumAtoms()):
            pos = conf.GetAtomPosition(i)
            atom = mol.GetAtomWithIdx(i)
            element = atom.GetSymbol()
            positions.append({'atom_id': i, 'element': element, 'x': pos.x, 'y': pos.y, 'z': pos.z})

        bonds = []
        for bond in mol.GetBonds():
            bond_type = str(bond.GetBondType())
            begin_atom = bond.GetBeginAtomIdx()
            end_atom = bond.GetEndAtomIdx()
            bonds.append({'begin_atom': begin_atom, 'end_atom': end_atom, 'bond_type': bond_type})

        pdb_string = Chem.MolToPDBBlock(mol, confId=conf_id)
        xyz_block = "{}\n\n".format(mol.GetNumAtoms())
        for i in range(mol.GetNumAtoms()):
            pos = conf.GetAtomPosition(i)
            atom = mol.GetAtomWithIdx(i)
            element = atom.GetSymbol()
            xyz_block += "{}\t{:.6f}\t{:.6f}\t{:.6f}\n".format(element, pos.x, pos.y, pos.z)

        mol_block = Chem.MolToMolBlock(mol, confId=conf_id)

        return {
            'success': True,
            'atom_count': mol.GetNumAtoms(),
            'positions': positions,
            'bonds': bonds,
            'energy': energy,
            'pdb_block': pdb_string,
            'xyz_block': xyz_block,
            'molblock': mol_block
        }
    except Exception as e:
        return {'error': str(e)}

def main():
    """Main function to process SMILES from command line arguments"""
    if len(sys.argv) < 2:
        print(json.dumps({"error": "No SMILES string provided"}))
        return
    
    smiles = sys.argv[1]
    result = generate_3d_structure(smiles)
    print(json.dumps(result))

if __name__ == '__main__':
    main()
