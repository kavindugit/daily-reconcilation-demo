# KTH ERP Enhancement

This project aims to automate core ERP processes for KTH Tyre House, focusing on Sales Summary Reporting and Supplier Invoice Matching.

## Project Structure

- `frontend/`: React application (Vite + Tailwind CSS)
- `backend/`: FastAPI application

## Getting Started

### Prerequisites

- Node.js (v18+)
- Python (v3.10+)

### Backend Setup

1. Navigate to the `backend` directory:
   ```powershell
   cd backend
   ```
2. Create a virtual environment:
   ```powershell
   python -m venv venv
   ```
3. Activate the virtual environment:
   - Windows: `.\venv\Scripts\activate`
   - Linux/macOS: `source venv/bin/activate`
4. Install dependencies:
   ```powershell
   pip install -r requirements.txt
   ```
5. Run the backend:
   ```powershell
   python app/main.py
   ```

### Frontend Setup

1. Navigate to the `frontend` directory:
   ```powershell
   cd frontend
   ```
2. Install dependencies:
   ```powershell
   npm install
   ```
3. Run the development server:
   ```powershell
   npm run dev
   ```

## Key Features

### Sales Summary Report (SSR)
Automates the verification of daily sales totals against payment slips using manual entry and simulated OCR.
