import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

/**
 * Runs a script via `ego-browser nodejs` (never Playwright/Puppeteer)
 * and captures stdout/stderr + exit code.
 */
function runEgoNodeScript(code) {
  return new Promise((resolve, reject) => {
    const child = spawn('ego-browser', ['nodejs'], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      reject(new Error(`Failed to launch ego-browser CLI: ${err.message}`));
    });
    child.on('close', (codeExit) => {
      resolve({ code: codeExit, stdout, stderr });
    });

    child.stdin.write(code);
    child.stdin.end();
  });
}

function parseMarker(output, marker) {
  const lines = output.split(/\r?\n/).reverse();
  for (const line of lines) {
    const idx = line.indexOf(marker);
    if (idx !== -1) {
      return line.slice(idx + marker.length).trim();
    }
  }
  return null;
}

export async function runApifyEgoAssist({ mode = 'check' } = {}) {
  const isAssist = mode === 'assist';
  const spaceName = isAssist ? 'stage5-apify-assist' : 'stage5-apify-verify';

  const inspectScript = `
const task = await taskSpace(${JSON.stringify(spaceName)});
console.log("EGO_APIFY_SPACE:" + task.spaceId);
const page = task.page("p1");

let navWarning = null;
try {
  await page.goto("https://console.apify.com/", { timeout: 25000 });
} catch (err) {
  navWarning = err && err.message ? err.message : String(err);
}
await page.waitForTimeout(1800);

const url = await page.url();
const title = await page.title();
let state = {
  href: url,
  hasCaptcha: false,
  needsLogin: /sign-in|login|auth/i.test(url),
  loggedIn: false,
  snippet: "",
};

try {
  state = await page.evaluate(() => {
    const text = (document.body?.innerText || "").slice(0, 4000);
    const lower = text.toLowerCase();
    const hasCaptcha =
      Boolean(document.querySelector('iframe[src*="turnstile"], iframe[src*="recaptcha"], iframe[src*="hcaptcha"], [data-sitekey]')) ||
      /verify you are human|captcha|cloudflare|robot check/i.test(text);
    const needsLogin =
      /sign-in|login|auth/.test(window.location.href.toLowerCase()) ||
      (/sign in|log in/i.test(text) && !/actors|runs|billing|storage|my actors/i.test(lower));
    const loggedIn =
      !needsLogin &&
      !hasCaptcha &&
      window.location.hostname.includes("console.apify.com") &&
      /actors|store|runs|storage|home|billing|settings/i.test(lower);
    return {
      href: window.location.href,
      hasCaptcha,
      needsLogin,
      loggedIn,
      snippet: text.replace(/\\s+/g, " ").slice(0, 220),
    };
  });
} catch (err) {
  navWarning = navWarning || (err && err.message ? err.message : String(err));
}

let handedOff = false;
if (${JSON.stringify(isAssist)} && (state.needsLogin || state.hasCaptcha || !state.loggedIn)) {
  await task.handOff();
  handedOff = true;
}

console.log("EGO_APIFY_JSON:" + JSON.stringify({
  mode: ${JSON.stringify(mode)},
  taskSpaceId: task.spaceId,
  url,
  title,
  loggedIn: state.loggedIn,
  needsLogin: state.needsLogin,
  hasCaptcha: state.hasCaptcha,
  handedOff,
  navWarning,
  snippet: state.snippet,
}));
`;

  const inspectRes = await runEgoNodeScript(inspectScript);
  const combinedOut = `${inspectRes.stdout}\n${inspectRes.stderr}`;
  const rawSpaceId = parseMarker(combinedOut, 'EGO_APIFY_SPACE:');
  const rawJson = parseMarker(combinedOut, 'EGO_APIFY_JSON:');

  const closeSpaceIfNeeded = async (spaceId) => {
    if (!spaceId) return false;
    const finishScript = `
const task = await taskSpace(${Number(spaceId)});
await task.finish({ keep: [] });
console.log("EGO_APIFY_CLOSED:" + task.spaceId);
`;
    const finishRes = await runEgoNodeScript(finishScript);
    if (finishRes.code !== 0) {
      throw new Error(
        `ego-browser finish failed (exit ${finishRes.code}): ${finishRes.stderr || finishRes.stdout}`,
      );
    }
    return true;
  };

  if (inspectRes.code !== 0 || !rawJson) {
    await closeSpaceIfNeeded(rawSpaceId).catch(() => {});
    throw new Error(
      `ego-browser inspect failed (exit ${inspectRes.code}).\nSTDOUT:\n${inspectRes.stdout}\nSTDERR:\n${inspectRes.stderr}`,
    );
  }

  const parsed = JSON.parse(rawJson);

  // Always close the task space cleanly unless we explicitly handed off to the user in --assist mode
  if (!parsed.handedOff) {
    parsed.closedSpace = await closeSpaceIfNeeded(parsed.taskSpaceId);
  } else {
    parsed.closedSpace = false;
  }

  return parsed;
}

async function main() {
  const args = process.argv.slice(2);
  const mode = args.includes('--assist') ? 'assist' : 'check';

  const result = await runApifyEgoAssist({ mode });
  console.log(JSON.stringify(result, null, 2));

  if (result.handedOff) {
    console.log(
      '\nAction required: Control has been handed off to you in Ego Lite. Complete Apify login or human verification manually in the opened space; this script will never bypass CAPTCHA.',
    );
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('[actor:ego-apify] Error:', err.message);
    process.exit(1);
  });
}
