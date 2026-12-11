/*
 * Repérage local des textes qui ressemblent à une information sensible (niveau « Équilibré »).
 *
 * C'est une estimation : un secret de forme inhabituelle peut passer (faux négatif) et un
 * texte ordinaire peut être écarté (faux positif). Aucun résultat n'est journalisé ; la
 * fonction ne renvoie que la catégorie repérée, jamais le texte ou un extrait.
 *
 * Ordre des contrôles, du plus fiable au moins fiable :
 *  1. formats publiés de clés et jetons (préfixes officiels, clés privées, JWT) ;
 *  2. validations mathématiques (carte bancaire : Luhn + préfixe ; IBAN : modulo 97) ;
 *  3. contexte (« mot de passe : … », lignes .env, chaînes de connexion, identifiants dans un lien,
 *     code de vérification annoncé) ;
 *  4. heuristiques sur un mot isolé (mélange de caractères, chaîne aléatoire longue).
 */

const KNOWN_FORMATS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----/,     // clés privées PEM, OpenSSH, PGP
  /PuTTY-User-Key-File-\d/,                            // clé privée PuTTY
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,                     // clé d'accès AWS
  /\bgh[pousr]_[A-Za-z0-9]{30,}/,                      // jetons GitHub
  /\bgithub_pat_[A-Za-z0-9_]{40,}/,
  /\bglpat-[A-Za-z0-9_-]{20,}/,                        // GitLab
  /\bnpm_[A-Za-z0-9]{36}\b/,                           // npm
  /\bpypi-[A-Za-z0-9_-]{50,}/,                         // PyPI
  /\bhf_[A-Za-z0-9]{30,}/,                             // Hugging Face
  /\bsk-(?:ant-|proj-|svcacct-)?[A-Za-z0-9_-]{20,}/,   // clés d'API « sk- » (OpenAI, Anthropic…)
  /\bxox[abprse]-[A-Za-z0-9-]{10,}/,                   // Slack
  /\bAIza[0-9A-Za-z_-]{35}/,                           // Google
  /\bya29\.[0-9A-Za-z_-]{20,}/,                        // jeton OAuth Google
  /\b[rs]k_(?:live|test)_[A-Za-z0-9]{16,}/,            // Stripe
  /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/,      // SendGrid
  /\bshp(?:at|ca|pa|ss)_[a-fA-F0-9]{32}\b/,            // Shopify
  /\bdop_v1_[a-f0-9]{64}\b/,                           // DigitalOcean
  /\bATATT[A-Za-z0-9_=-]{20,}/,                        // Atlassian
  /\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/,                  // bot Telegram
  /\b[MN][A-Za-z\d]{23,25}\.[\w-]{6}\.[\w-]{27,38}\b/, // Discord
  /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/, // JWT
  /\bAccountKey=[A-Za-z0-9+/=]{40,}/,                  // stockage Azure
];

// Valeurs qui décrivent un type ou un exemple, pas un secret : « password: string », « token = *** ».
const PLACEHOLDER = /^(?:["'`]?)(?:string|number|boolean|null|undefined|none|true|false|required|optional|xxx+|\*+|\.{3}|…|<.*|\[.*|\$\{[^}]*\}|\{\{[^}]*\}\}|process\.env\.\w+|os\.environ\b.*|env\(.*\)|%\w+%|\$\w+)(?:["'`,;]?)$/i;

const LABEL = String.raw`(?:password|passwd|passphrase|pwd|mot de passe|mdp|secret|client[_ -]?secret|token|access[_ -]?token|refresh[_ -]?token|api[_ -]?key|apikey|access[_ -]?key|private[_ -]?key|pin|code pin|passcode)`;
// Le libellé doit être suivi de « : », « = » ou « => » : « le secret est simple » n'est pas repéré.
const LABELLED_VALUE = new RegExp(String.raw`\b${LABEL}\b["']?\s*(?:[:=]|=>)\s*("[^"\n]{4,}"|'[^'\n]{4,}'|[^\s,;]{4,})`, 'gi');
const BEARER = /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/-]{16,}=*/;
const ENV_LINE = /^\s*(?:export\s+)?[A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|PWD|API_?KEY|PRIVATE_?KEY|ACCESS_?KEY|CREDENTIALS?)[A-Z0-9_]*\s*=\s*(\S+)/m;
const CONNECTION = /(?:^|;)\s*(?:password|pwd)\s*=\s*([^;\s]+)/i;
const URL_CREDENTIALS = /\b[a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:([^/\s@]+)@/i;
const VERIFICATION_CODE = /\b(?:code|pin|otp|2fa|passcode)\b[^\n\d]{0,40}\b(\d{4,8})\b/i;
const VERIFICATION_WORDS = /\b(?:v[ée]rification|verification|s[ée]curit[ée]|security|authentification|authentication|connexion|login|sign-?in|usage unique|one[- ]time|2fa|otp|pin|passcode|confirmation)\b/i;

function luhn(digits) {
  let sum = 0;
  for (let index = 0; index < digits.length; index++) {
    let value = Number(digits[digits.length - 1 - index]);
    if (index % 2 === 1) { value *= 2; if (value > 9) value -= 9; }
    sum += value;
  }
  return sum % 10 === 0;
}

function ibanValid(value) {
  if (value.length < 15 || value.length > 34) return false;
  const moved = (value.slice(4) + value.slice(0, 4)).replace(/[A-Z]/g, (letter) => String(letter.charCodeAt(0) - 55));
  let rest = 0;
  for (const digit of moved) rest = (rest * 10 + Number(digit)) % 97;
  return rest === 1;
}

function entropy(text) {
  const counts = new Map();
  for (const character of text) counts.set(character, (counts.get(character) || 0) + 1);
  let bits = 0;
  for (const count of counts.values()) { const p = count / text.length; bits -= p * Math.log2(p); }
  return bits;
}

const realValue = (value) => value && !PLACEHOLDER.test(value.trim());

function bankCard(text) {
  for (const match of text.matchAll(/(?<![\d.,])(?:\d[ -]?){12,18}\d(?![\d.,])/g)) {
    const digits = match[0].replace(/\D/g, '');
    // Les numéros de carte commencent par 2 à 6 (Mastercard, Visa, Amex, Discover, UnionPay…).
    if (digits.length >= 13 && digits.length <= 19 && /^[2-6]/.test(digits) && luhn(digits)) return true;
  }
  return false;
}

function iban(text) {
  for (const match of text.toUpperCase().matchAll(/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,30}\b/g)) {
    if (ibanValid(match[0].replace(/ /g, ''))) return true;
  }
  return false;
}

// Un seul « mot » copié : mot de passe ou jeton probable ?
function isolatedSecret(text) {
  if (/\s/.test(text) || text.length < 8) return false;
  const isLink = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) || /^www\./i.test(text);
  const isMail = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(text);
  const isPath = /^[a-z]:[\\/]|^\\\\|^\.{0,2}\//i.test(text);
  const isFile = /^[^\\/:*?"<>|]+\.[a-z][a-z0-9]{1,4}$/i.test(text) && !/[!#$%&*+=?^~]/.test(text);
  const isVersion = /^v?\d+(?:\.\d+){1,3}(?:[-+][\w.]+)?$/i.test(text);
  const isDate = /^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}$/.test(text);
  const isHex = /^(?:0x)?[0-9a-f]+$/i.test(text);                  // empreintes Git, couleurs, hachages
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text);
  const isTag = /^[#@][\p{L}\d_]+$/u.test(text);
  if (isLink || isMail || isPath || isFile || isVersion || isDate || isHex || isUuid || isTag) return false;
  // Les séparateurs « - _ . » des identifiants (mon-fichier-2) ne comptent pas comme symboles.
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9\-_.]/].filter((pattern) => pattern.test(text)).length;
  if (text.length <= 64 && classes >= 3 && /\d/.test(text)) return true;
  return text.length >= 24 && /^[A-Za-z0-9+/=_.-]+$/.test(text) && /\d/.test(text) && /[A-Za-z]/.test(text) && entropy(text) >= 3.5;
}

/**
 * Renvoie la catégorie repérée (`'format'`, `'card'`, `'iban'`, `'context'`, `'code'`, `'isolated'`)
 * ou `null`. Une valeur non nulle signifie : ne pas garder ce texte.
 */
export function sensitiveReason(input) {
  if (typeof input !== 'string') return null;
  const text = input.trim();
  if (!text) return null;
  if (KNOWN_FORMATS.some((pattern) => pattern.test(text))) return 'format';
  if (bankCard(text)) return 'card';
  if (iban(text)) return 'iban';
  for (const match of text.matchAll(LABELLED_VALUE)) if (realValue(match[1].replace(/^["']|["']$/g, ''))) return 'context';
  if (BEARER.test(text)) return 'context';
  const env = ENV_LINE.exec(text);
  if (env && realValue(env[1])) return 'context';
  const connection = CONNECTION.exec(text);
  if (connection && realValue(connection[1])) return 'context';
  if (URL_CREDENTIALS.test(text)) return 'context';
  if (text.length <= 400 && VERIFICATION_CODE.test(text) && VERIFICATION_WORDS.test(text)) return 'code';
  if (isolatedSecret(text)) return 'isolated';
  return null;
}

export const looksSensitive = (input) => sensitiveReason(input) !== null;
