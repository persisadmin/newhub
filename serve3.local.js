const { spawn } = require("child_process");
const fs = require("fs");
const vars = JSON.parse(fs.readFileSync("../var.json", "utf8"));
const env = { ...process.env };
for (const [k, v] of Object.entries(vars)) if (v != null) env[k] = String(v);
env.PORT = process.env.PORT || "3106";
spawn("node", ["node_modules/next/dist/bin/next", "start"], { env, stdio: "inherit" });
