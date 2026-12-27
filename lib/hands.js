/**
 * Who does what in a 健檢 (lib/checks.js): the conversation itself thinks, decides and does the hard parts on the best
 * model; finding things out goes to `scout` (haiku), an ordinary change to `maker` (sonnet). What they read stays with
 * them, so the dear conversation does not reread it on every turn. Given to claude with --agents (a file).
 */
const path = require('path');

const HANDS_FILE = path.join(__dirname, 'hands.json');
// Any other agent a check starts, without a model of its own, would run on the check's: seen with claude 2.1.358
// (2026-12-26), this sets the model of those only, and scout and maker keep theirs.
const HANDS_ENV = { CLAUDE_CODE_SUBAGENT_MODEL: 'sonnet' };
const SCOUTS = '翻檔案、搜尋、跑測試交給 scout（便宜的模型），叫它只回結論和檔案行號，不要貼整份內容';

module.exports = { HANDS_FILE, HANDS_ENV, SCOUTS };
