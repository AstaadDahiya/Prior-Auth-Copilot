import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import dotenv from "dotenv";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import express from "express";
import cors from "cors";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;

if (!GEMINI_API_KEY) {
  console.error("Error: GEMINI_API_KEY environment variable is missing.");
  process.exit(1);
}

const server = new Server(
  {
    name: "prior-auth-copilot",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {},
      extensions: {
        "ai.promptopinion/fhir-context": {
          scopes: [
            {
              name: "patient/*.rs", // Read access to all patient resources
              required: true
            },
            {
              name: "offline_access", // Allows background processing
              required: false
            }
          ]
        }
      }
    },
  }
);

/**
 * Helper to call Gemini API
 */
async function callGemini(prompt) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${GEMINI_API_KEY}`;
  
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.3 }
    })
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`Gemini API error: ${response.status} ${response.statusText}\n${errorBody}`);
  }

  const data = await response.json();
  const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
  
  if (!rawText) {
     throw new Error("Failed to extract text from Gemini response");
  }

  return rawText;
}

/**
 * Helper to safely parse Gemini JSON response
 */
function parseGeminiJson(rawText) {
  const clean = rawText.replace(/```json|```/g, "").trim();
  try {
    return JSON.parse(clean);
  } catch (error) {
    throw new Error(`Failed to parse JSON from Gemini response. Raw response:\n${rawText}`);
  }
}

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "analyze_patient_fhir",
        description: "Analyzes a synthetic FHIR bundle and extracts key clinical details for prior authorization.",
        inputSchema: {
          type: "object",
          properties: {
            fhir_bundle: {
              type: "string",
              description: "A synthetic FHIR R4 JSON bundle as a string"
            }
          },
          required: ["fhir_bundle"]
        }
      },
      {
        name: "draft_prior_auth",
        description: "Drafts a formal prior authorization letter and assesses denial risks based on a clinical summary.",
        inputSchema: {
          type: "object",
          properties: {
            clinical_summary: {
              type: "object",
              description: "Output from analyze_patient_fhir tool"
            },
            procedure_code: {
              type: "string",
              description: "CPT or HCPCS code for the proposed treatment"
            },
            payer_name: {
              type: "string",
              description: "Name of insurance payer (e.g., 'Aetna')"
            }
          },
          required: ["clinical_summary", "procedure_code", "payer_name"]
        }
      },
      {
        name: "get_synthetic_fhir_example",
        description: "Returns a realistic synthetic FHIR bundle for testing (diabetes patient, insulin request).",
        inputSchema: {
          type: "object",
          properties: {}
        }
      }
    ]
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    if (name === "get_synthetic_fhir_example") {
      const samplePath = path.join(__dirname, "sample-fhir.json");
      const sampleData = await fs.readFile(samplePath, "utf-8");
      return {
        content: [{ type: "text", text: sampleData }]
      };
    } 
    
    else if (name === "analyze_patient_fhir") {
      const { fhir_bundle } = args;
      if (!fhir_bundle) {
        throw new Error("Missing required argument: fhir_bundle");
      }

      // Basic validation
      try {
         JSON.parse(fhir_bundle);
      } catch(e) {
          throw new Error("Invalid FHIR bundle: Must be a valid JSON string.");
      }

      const prompt = `
You are an expert clinical documentation specialist. Analyze the following FHIR R4 bundle and extract key clinical details to support a prior authorization request.

FHIR Bundle:
${fhir_bundle}

Output your analysis strictly in the following JSON format:
{
  "patient_summary": "string, age, sex, key diagnoses",
  "primary_diagnosis": "string, ICD-10 code + plain name",
  "proposed_treatment": "string, drug or procedure being requested",
  "severity_indicators": ["string", "clinical signals that support medical necessity"],
  "treatment_history": "string, what has already been tried",
  "justification_hooks": ["string", "3-5 phrases to anchor the PA narrative"]
}

Return ONLY valid JSON. No markdown, no backticks, no explanation. Your entire response must be parseable by JSON.parse().
`;
      const rawText = await callGemini(prompt);
      const parsedData = parseGeminiJson(rawText);

      return {
        content: [{ type: "text", text: JSON.stringify(parsedData, null, 2) }]
      };
    }
    
    else if (name === "draft_prior_auth") {
      const { clinical_summary, procedure_code, payer_name } = args;
      if (!clinical_summary || !procedure_code || !payer_name) {
          throw new Error("Missing required arguments: clinical_summary, procedure_code, and payer_name are required.");
      }

      const prompt = `
You are an expert medical coder and billing specialist. Draft a formal prior authorization letter based on the clinical summary below.

Clinical Summary:
${JSON.stringify(clinical_summary, null, 2)}

Procedure Code (CPT/HCPCS): ${procedure_code}
Payer Name: ${payer_name}
Use today's date: ${new Date().toLocaleDateString('en-US', {year:'numeric', month:'long', day:'numeric'})}

The letter_text MUST follow this exact structure:
1. Date + payer address block
2. Re: Prior Authorization Request for [Patient Name, DOB, Member ID]
3. Clinical Necessity Summary (2-3 paragraphs using justification_hooks from the summary)
4. Treatment History & Step Therapy Documentation
5. Supporting Diagnosis Codes
6. Requested Procedure/Medication with CPT/HCPCS
7. Physician signature block

Output strictly in the following JSON format:
{
  "letter_text": "string, complete, formal prior authorization letter following the structure above",
  "icd10_codes": ["string", "relevant diagnosis codes"],
  "cpt_codes": ["string", "procedure codes used"],
  "medical_necessity_score": number, // 1-10 confidence in approval
  "denial_risks": [
    { "reason": "string", "rebuttal": "string" } // top 3 likely denial reasons + preemptive rebuttals
  ]
}

Return ONLY valid JSON. No markdown, no backticks, no explanation. Your entire response must be parseable by JSON.parse().
`;
      
      const rawText = await callGemini(prompt);
      const parsedData = parseGeminiJson(rawText);

      return {
        content: [{ type: "text", text: JSON.stringify(parsedData, null, 2) }]
      };
    }
    
    else {
      throw new Error(`Unknown tool: ${name}`);
    }
  } catch (error) {
    return {
      content: [{ type: "text", text: `Error: ${error.message}` }],
      isError: true,
    };
  }
});

async function main() {
  const app = express();
  app.use(cors());

  // Simple API Key Authentication
  const EXPECTED_API_KEY = process.env.MCP_API_KEY || "my-secret-key";
  app.use((req, res, next) => {
    const providedKey = req.headers["x-api-key"];
    if (providedKey !== EXPECTED_API_KEY) {
      console.warn("Unauthorized connection attempt.");
      return res.status(401).send("Unauthorized: Invalid API Key");
    }
    next();
  });

  const transports = new Map();

  app.get("/sse", async (req, res) => {
    console.log("New SSE connection established");
    const transport = new SSEServerTransport("/messages", res);
    transports.set(transport.sessionId, transport);

    res.on("close", () => {
      console.log(`SSE connection closed: ${transport.sessionId}`);
      transports.delete(transport.sessionId);
    });

    await server.connect(transport);
  });

  app.post("/messages", express.json(), async (req, res) => {
    const sessionId = req.query.sessionId;
    const transport = transports.get(sessionId);

    if (transport) {
      await transport.handlePostMessage(req, res, req.body);
    } else {
      res.status(404).send("Session not found");
    }
  });

  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Prior Auth Copilot MCP Server running with SSE`);
    console.log(`SSE Endpoint: http://localhost:${PORT}/sse`);
    console.log(`Message Endpoint: http://localhost:${PORT}/messages`);
  });
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
