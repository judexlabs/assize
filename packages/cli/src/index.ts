import { runCli } from './cli.ts';

const exitCode = await runCli(process.argv.slice(2), {
  stdout: (line) => {
    process.stdout.write(`${line}\n`);
  },
  stderr: (line) => {
    process.stderr.write(`${line}\n`);
  },
});

if (exitCode !== 0) {
  process.exitCode = exitCode;
}
