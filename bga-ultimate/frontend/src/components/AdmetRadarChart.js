import React from 'react';
import { Radar } from 'react-chartjs-2';
import {
  Chart as ChartJS,
  RadialLinearScale,
  PointElement,
  LineElement,
  Filler,
  Tooltip,
  Legend,
} from 'chart.js';
import { Paper, Typography, makeStyles } from '@material-ui/core';

ChartJS.register(
  RadialLinearScale,
  PointElement,
  LineElement,
  Filler,
  Tooltip,
  Legend
);

const useStyles = makeStyles((theme) => ({
  paper: {
    padding: theme.spacing(2),
    height: '100%',
  },
  chartContainer: {
    height: '300px', // Adjust height as needed
    position: 'relative',
  },
}));

const AdmetRadarChart = ({ data }) => {
  const classes = useStyles();

  if (!data) {
    return (
      <Paper className={classes.paper}>
        <Typography>No ADMET data available.</Typography>
      </Paper>
    );
  }

  // --- Data Transformation --- 
  // The mock data is nested. We need to extract relevant scores for the radar chart.
  // Let's pick key ADMET properties. Adjust these labels and data extraction as needed.
  const labels = [
    'Oral Absorb.',
    'BBB Perm.',
    'Caco-2 Perm.',
    'CYP Inhibition',
    'hERG Risk',
    'Hepatotoxicity'
  ];

  const normalize01 = (v, max) => {
    if (typeof v !== 'number') return 0;
    return Math.max(0, Math.min(1, v / (max || 1)));
  };
  const invertRisk = (risk) => {
    if (risk === 'low') return 1.0;
    if (risk === 'medium') return 0.5;
    if (risk === 'high') return 0.2;
    return 0.0;
  };

  const oralBio = normalize01(data?.absorption?.oral_bioavailability, 100) * 100;
  const logbb = typeof data?.distribution?.logbb === 'number' ? data.distribution.logbb : 0;
  const bbbPerm = (1 / (1 + Math.exp(-logbb))) * 100;
  const caco2 = normalize01(data?.absorption?.caco2_permeability, 2) * 100;
  const cypMap = data?.metabolism?.cyp_inhibition || {};
  const cypYes = Object.values(cypMap).filter(v => v === 'yes').length;
  const cypInhib = (Object.keys(cypMap).length ? (cypYes / Object.keys(cypMap).length) : 0) * 100;
  const hergScore = invertRisk(data?.toxicity?.herg_inhibition) * 100;
  const hepatotoxScore = invertRisk(data?.toxicity?.hepatotoxicity) * 100;

  const chartValues = [
    oralBio,
    bbbPerm,
    caco2,
    cypInhib,
    hergScore,
    hepatotoxScore
  ];

  const chartData = {
    labels: labels,
    datasets: [
      {
        label: 'ADMET Profile (Higher is Better)',
        data: chartValues,
        backgroundColor: 'rgba(153, 102, 255, 0.2)',
        borderColor: 'rgba(153, 102, 255, 1)',
        borderWidth: 1,
        pointBackgroundColor: 'rgba(153, 102, 255, 1)',
        pointBorderColor: '#fff',
        pointHoverBackgroundColor: '#fff',
        pointHoverBorderColor: 'rgba(153, 102, 255, 1)'
      },
    ],
  };

  const options = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        position: 'top',
      },
      title: {
        display: true,
        text: 'ADMET Properties Overview (Normalized)',
      },
      tooltip: {
         callbacks: {
           label: function(context) {
             let label = context.dataset.label || '';
             if (label) {
               label += ': ';
             }
             const propertyName = context.label;
             // Find original data point to show classification/details if needed
             // This requires mapping back from the label, which is complex
             // For simplicity, just show the normalized score for now.
             if (context.parsed.r !== null) {
               label += context.parsed.r.toFixed(0) + ' / 100'; 
             }
             return label;
           }
         }
      }
    },
    scales: {
      r: {
        beginAtZero: true,
        max: 100,
        ticks: {
           stepSize: 20
        },
        pointLabels: {
          font: {
            size: 10 // Smaller font for labels if they overlap
          }
        }
      },
    },
  };

  return (
    <Paper className={classes.paper}>
      <div className={classes.chartContainer}>
        <Radar options={options} data={chartData} />
      </div>
    </Paper>
  );
};

export default AdmetRadarChart;