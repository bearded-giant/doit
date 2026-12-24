// The same patterns as claude-code-config hooks/notion_gate.py; secret-samples.json is one file in both repos and
// both test suites run it, so a pattern changed on one side only fails there.
const SECRETS = {
    "Vault token": /\bhvs\.[A-Za-z0-9_-]{20,}/,
    "AWS key": /\bAKIA[0-9A-Z]{16}\b/,
    "GitHub token": /\bgh[pousr]_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{30,}/,
    "GitLab token": /\bglpat-[A-Za-z0-9_-]{20,}/,
    "Anthropic key": /\bsk-ant-[A-Za-z0-9_-]{20,}/,
    "API key": /\bsk-(?!ant)[A-Za-z0-9_-]{32,}/,
    "Slack token": /\bxox[abeprs]-[A-Za-z0-9-]{20,}/,
    "Notion token": /\b(?:ntn_|secret_)[A-Za-z0-9]{40,}/,
    "Atlassian token": /\bATATT[A-Za-z0-9_=-]{30,}/,
    "credential assignment": /\b\w*(?:token|secret|password|api_key)\s*[:=]\s*["']?(?=[^\s"']*\d)[\w+/-]{24,}/i,
    "private key": /-----BEGIN [A-Z ]*PRIVATE KEY/,
    JWT: /\beyJ[A-Za-z0-9_-]{20,}\.eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/,
    "URL with a password": /\b[a-z][a-z0-9+]*:\/\/[^\s:/@]+:[^\s@<>{}$*]{6,}@(?!localhost|127\.)/,
};

export const secretsIn = text => Object.keys(SECRETS).filter(kind => SECRETS[kind].test(text || ""));
