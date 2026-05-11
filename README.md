# Prior Auth Copilot MCP Server

The Prior Auth Copilot MCP Server is a Node.js-based tool designed to assist healthcare professionals in processing and generating prior authorization requests. By connecting directly with the Google Gemini 2.0 Flash API, this server analyzes FHIR clinical data and drafts formal prior authorization letters with denial risk assessments.

## Features

This server exposes the following MCP tools:

1. **`analyze_patient_fhir`**
   - **Input**: A stringified FHIR R4 JSON bundle (`fhir_bundle`).
   - **Output**: JSON containing patient summary, primary diagnosis, proposed treatment, severity indicators, treatment history, and clinical justification hooks.

2. **`draft_prior_auth`**
   - **Input**: A `clinical_summary` (JSON object from the analyze tool), `procedure_code`, and `payer_name`.
   - **Output**: JSON containing a formal PA letter (`letter_text`), ICD-10/CPT codes, medical necessity confidence score, and pre-emptive denial rebuttals.

3. **`get_synthetic_fhir_example`**
   - **Input**: None.
   - **Output**: Returns a realistic synthetic FHIR bundle (JSON) for a diabetes patient requesting insulin.

## How to Run Locally

### Prerequisites
- Node.js installed (v18+ recommended)
- A Google Gemini API Key

### Setup
1. Clone or download this repository.
2. Install dependencies:
   ```bash
   npm install
   ```
3. Copy the example `.env` file and add your Gemini API Key:
   ```bash
   cp .env.example .env
   # Edit .env and set GEMINI_API_KEY=your_key_here
   ```

### Execution
The server runs via standard input/output (stdio) and is meant to be consumed by an MCP client. You can start it locally using:
```bash
npm start
```
*Note: Because it uses stdio, running it manually will just wait for JSON-RPC messages over stdin. You should configure an MCP client to launch this process.*

## Sample Tool Call

If you're testing this server in an MCP client, you can use the `get_synthetic_fhir_example` tool to retrieve a valid payload, then feed it into `analyze_patient_fhir`:

**Step 1: Get FHIR Sample**
```json
// Call get_synthetic_fhir_example
{}
```

**Step 2: Analyze FHIR**
```json
// Call analyze_patient_fhir
{
  "fhir_bundle": "{\"resourceType\":\"Bundle\",\"entry\":[...]}" // Pass the output from step 1
}
```

**Step 3: Draft Prior Auth**
```json
// Call draft_prior_auth
{
  "clinical_summary": { ... }, // Pass the JSON output from step 2
  "procedure_code": "J1610",
  "payer_name": "Aetna"
}
```

## Configuring in Prompt Opinion

To use this server in Prompt Opinion or any standard MCP client, configure the server definition in your settings:

```json
{
  "mcpServers": {
    "prior-auth-copilot": {
      "command": "node",
      "args": [
        "/Users/aryandahiya/Desktop/Main Projects/Prior Auth Copilot/index.js"
      ],
      "env": {
        "GEMINI_API_KEY": "YOUR_GEMINI_API_KEY_HERE"
      }
    }
  }
}
```
*(You can copy and paste this exact block directly into Prompt Opinion)*
