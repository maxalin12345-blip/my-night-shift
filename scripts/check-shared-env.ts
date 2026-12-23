import { SHARED_ENV_NAMES, loadSharedEnvironment } from "../env-bootstrap.js";

loadSharedEnvironment();
for (const name of SHARED_ENV_NAMES) {
  if (name === "FCC_BASE_URL") continue;
  console.log(`${name}=${process.env[name] ? "present" : "missing"}`);
}
