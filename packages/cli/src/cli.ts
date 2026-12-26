import { cmdLogin, cmdReview, cmdUpload } from './commands/cloud-commands.ts';
import { cmdInit, cmdRun, cmdValidate, cmdGrade, type CliIo } from './commands/core-commands.ts';
import { cmdCompare, cmdVerify } from './commands/report-commands.ts';
import { startStdioMcpServer } from './mcp/server.ts';

const USAGE = `assize — Controlled (Driver x Arm) ablation evaluation CLI

Commands:
  login     Configure OIDC issuer or API key
  init      Scaffold a declarative evals/ suite
  validate  Validate suite YAML, frontmatter, and refs
  run       Run evaluation matrix and save Trace Bundle
  grade     Re-grade an existing Trace Bundle offline
  compare   Compute paired significance, attribution, and ROI
  review    List or resolve INCONCLUSIVE trials
  verify    Verify SHA-256 manifest and Ed25519 attestation
  upload    Upload local Trace Bundle (SELF_REPORTED_LOCAL)
  mcp       Start workspace-jailed local stdio MCP server`;

export async function runCli(argv: string[], io: CliIo): Promise<number> {
  const [command, ...rest] = argv;
  if (!command || command === '--help' || command === '-h') {
    io.stdout(USAGE);
    return 0;
  }

  switch (command) {
    case 'login':
      return cmdLogin(rest, io);
    case 'init':
      return cmdInit(rest, io);
    case 'validate':
      return cmdValidate(rest, io);
    case 'run':
      return cmdRun(rest, io);
    case 'grade':
      return cmdGrade(rest, io);
    case 'compare':
      return cmdCompare(rest, io);
    case 'review':
      return cmdReview(rest, io);
    case 'verify':
      return cmdVerify(rest, io);
    case 'upload':
      return cmdUpload(rest, io);
    case 'mcp': {
      await startStdioMcpServer(process.cwd());
      return 0;
    }
    default:
      io.stderr(`Unknown command: ${command}\n${USAGE}`);
      return 2;
  }
}
