import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';

console.log("Starting MCP server test...");
const server = spawn('node', ['index.js']);

let clinicalSummary = null;

server.stdout.on('data', (data) => {
  try {
    const lines = data.toString().trim().split('\n');
    for (const line of lines) {
      if (!line) continue;
      const parsed = JSON.parse(line);
      console.log(`\n[Server Response ID: ${parsed.id}]`);
      if (parsed.result && parsed.result.content) {
         const text = parsed.result.content[0].text;
         console.log(text);
         if (parsed.id === 3) {
             try {
               clinicalSummary = JSON.parse(text);
             } catch (e) {}
         }
      } else {
         console.log(JSON.stringify(parsed, null, 2));
      }
    }
  } catch (e) {
    console.log(`STDOUT (raw): ${data}`);
  }
});

server.stderr.on('data', (data) => {
  console.error(`STDERR: ${data}`);
});

function send(obj) {
  server.stdin.write(JSON.stringify(obj) + '\n');
}

// 1. Init
send({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "test", version: "1.0.0" }
  }
});

setTimeout(() => {
  send({ jsonrpc: "2.0", method: "notifications/initialized" });

  // 2. Call get_synthetic_fhir_example
  console.log("\n>>> Calling get_synthetic_fhir_example...");
  send({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: {
      name: "get_synthetic_fhir_example",
      arguments: {}
    }
  });
}, 500);

setTimeout(() => {
  // 3. Call analyze_patient_fhir
  console.log("\n>>> Calling analyze_patient_fhir...");
  const fhirData = fs.readFileSync(path.resolve('sample-fhir.json'), 'utf8');
  send({
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: {
      name: "analyze_patient_fhir",
      arguments: {
        fhir_bundle: fhirData
      }
    }
  });
}, 2000);

setTimeout(() => {
  // 4. Call draft_prior_auth
  console.log("\n>>> Calling draft_prior_auth...");
  if (clinicalSummary) {
      send({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: {
          name: "draft_prior_auth",
          arguments: {
            clinical_summary: clinicalSummary,
            procedure_code: "J1817",
            payer_name: "Aetna"
          }
        }
      });
  } else {
      console.error("Failed to extract clinicalSummary from step 3");
  }
}, 10000);

setTimeout(() => {
  console.log("\nTest complete. Shutting down server.");
  server.kill();
}, 25000);
