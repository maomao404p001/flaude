/** The Sift tool as Claude sees it (offered by lib/htmlmcp.js while a local model is there; done by lib/sift.js). */
const SIFT = {
  name: 'Sift',
  title: 'Let the local model pick lines from a long file',
  description: 'Have the free model on this machine look through a long text file (a log, test or build output you saved to a file) for the lines that answer '
    + 'a question, so you do not read it all yourself. Returns those lines word for word with their numbers. For questions Grep cannot put in a pattern; for a known '
    + 'word use Grep, and for whether tests passed use the exit code. About a second per 40 lines, up to a minute more the first time; a file of a few thousand '
    + 'lines takes several calls (`from`). It can miss lines.',
  inputSchema: {
    type: 'object',
    properties: {
      file: { type: 'string', description: 'The file, in this project\'s folder or the temp folder.' },
      question: { type: 'string', description: 'One plain question, such as "What went wrong or failed?"' },
      from: { type: 'number', description: 'The line to begin at. Default 1.' },
    },
    required: ['file', 'question'],
  },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
};

const SIFT_NOTE = 'For a long log or saved command output (over about 200 lines) and a question Grep cannot put in a pattern, use mcp__flaude__Sift instead of '
  + 'reading it: a free model on this machine picks the lines. It can miss some.';

module.exports = { SIFT, SIFT_NOTE };
