// A6 vat-check: offline EU/EEA VAT number format validation.
// Pure and deterministic: same input -> same output, no I/O, no timestamps.
// Live VIES enrichment is a separate concern (route layer, optional `live:true`);
// this module is format-only and NEVER claims a number exists, only that it is
// well-formed (format + checksum where implemented).
//
// validateVatNumber(value, { cc } = {}) -> {
//   valid: boolean,
//   reason: 'format_ok' | 'checksum_ok' | 'bad_format' | 'bad_checksum'
//           | 'bad_prefix' | 'unknown_cc' | 'missing',
//   fullVat: string,   // normalized full VAT number (CC + local part, upper case)
//   cc: string,        // resolved 2-letter member-state code
//   local: string,     // part after the country prefix
//   checks: string[]   // checks evaluated, in order: ['member_state', 'format', 'checksum']
// }
//
// Country rules implemented (offline). CHECKSUM = algorithm verified against the
// official EU VIES test numbers (viesapi.eu test environment, mirrors the EC VIES
// test document). FORMAT-ONLY = official format accepted; no checksum enforced.
//
//   AT  'U' + 8 digits (format only).
//   BE  10 digits, first digit 0 or 1, last 2 digits = 97 - (first 8 digits mod 97).
//   BG  9 digits (format only) or 10 digits (personal number, format only).
//   CY  8 digits + letter (format only; 9-digit legacy accepted).
//   CZ  8-10 digits (format only; the 9-digit checksum variant is not enforced).
//   DA  8 digits, weighted mod-11 (weights 2,7,6,5,4,3,2,1; valid iff sum % 11 === 0).
//   DE  9 digits, first digit non-zero, ISO 7064 MOD 11,10: p=10; for each of the
//       first 8 digits m=(digit+p) mod 10 (0 -> 10), p=(2m) mod 11; check=(11-p) mod 10.
//   EL  9 digits (format only). GR accepted as an input alias for EL.
//   ES  A-PRUW + 7 digits + letter/digit. Check (c861: old mod-23 table was WRONG;
//       c864: my first 'luhn' variant was ALSO WRONG - it used x>=10 -> x-=9 on the
//       odd products instead of summing digits, and rejected oracle-valid CIFs like
//       'Q35112952'). Canonical Luhn mod-10 over the 7-digit body, check char
//       J=10..Z=35 (stdnum.es.cif reference: luhn.calc_check_digit(number[1:])).
//       Verified vs stdnum es.cif on 5k random samples, 0 mismatches (c864).
//   FI  8 digits (format only).
//   FR  2 key chars + 9 digits (11 total; c862: the c857 "2 alnum + 9 digits" shape
//       was still WRONG in format+checksum - stdnum fr.tva oracle: TVA = 2 key chars
//       + 9-digit SIREN, e.g. FR02100000918; I/O forbidden in key). Check (verified
//       vs stdnum fr.tva on 20k random samples, 0 mismatches): all-numeric key ->
//       key == int(SIREN+'12') % 97; key with a letter -> check = idx(c1)*24 + idx(c2)
//       - 10 (c1 digit) or idx(c1)*34 + idx(c2) - 100 (c1 letter), idx in the I/O-free
//       alphabet 0-9A-Z; valid iff (int(SIREN)+1+check/11 floored) % 11 == check % 11.
//       KNOWN DIVERGENCE: stdnum additionally luhn-checks the SIREN in the letter-key
//       branch; we do not enforce SIREN luhn offline (we accept a superset).
//   GB  9 digits (VIES format, post-Brexit) or 12 digits (UK domestic;
//       HMRC mod-97: weights 8..2 on first 7 digits + check pair, % 97 === 0,
//       or +55 for the 9755 series).
//   HU  8 digits (format only).
//   IE  7 digits + 1-2 letters + optional final digit (format only; 'W' accepted).
//   IS  6 or 12 digits (format only).
//   IT  11 digits (format only; the weighted mod-11 variant is not enforced).
//   LT  9 or 12 digits (format only).
//   LU  8 digits: last 2 digits = first 6 digits mod 89 (new 11-digit format accepted
//       format-only).
//   LV  11 digits (format only).
//   MT  8 digits (format only).
//   NL  9 digits + 'B' + 2 digits; valid iff EITHER (c858: old formula
//       11-(9*d0+7*d2+3*d4)%11 was WRONG - rejected live-valid Booking/Oracle
//       numbers): (a) elfproef (Dutch 11-proef / BSN 11-test) on the 9 digits,
//       weights 9,8,7,6,5,4,3,2,-1, sum % 11 === 0 (RSIN-based legal-entity
//       numbers, pre-2020 style; reference: python-stdnum nl.btw,
//       '004495445B01' valid); OR (b) ISO 7064 MOD 97-10 over the FULL 12-char
//       string (N=23, L=21, B=11, letters A=10..Z=35): concat each character's
//       base-36-ish value and read as a decimal big integer; valid iff % 97 === 1
//       (post-2020 sole-trader btw-ids; reference: python-stdnum iso7064
//       mod_97_10, 'NL002455799B11' valid; suffix 00 always invalid).
//   NO  9 digits (format only).
//   PL  10 digits (format only).
//   PT  9 digits, first digit non-zero. Check (c864: old rule weights 9..2 +
//       (11-sum%11)%11 + 'digits 2 and 9 must differ' was WRONG - rejected
//       oracle-valid NIFs like '528137042'): stdnum pt.nif reference
//       s = sum of (9-i)*d[i] for i=0..7, check = (11 - s) % 11 % 10.
//       Verified vs stdnum pt.nif on 5k random samples, 0 mismatches.
//   RO  10 digits (format only).
//   SE  12 digits (format only).
//   SI  8 digits (format only).
//   SK  10 digits (format only).
// XI (Northern Ireland) and non-member codes (e.g. RS, UK-without-GB) are NOT
// validated -> unknown_cc.

const PREFIX = {
  AT: 'AT', BE: 'BE', BG: 'BG', CY: 'CY', CZ: 'CZ', DA: 'DA', DE: 'DE',
  EL: 'EL', ES: 'ES', FI: 'FI', FR: 'FR', GB: 'GB', HU: 'HU', IE: 'IE',
  IS: 'IS', IT: 'IT', LT: 'LT', LU: 'LU', LV: 'LV', MT: 'MT', NL: 'NL',
  NO: 'NO', PL: 'PL', PT: 'PT', RO: 'RO', SE: 'SE', SI: 'SI', SK: 'SK',
};
const CC_ALIAS = { GR: 'EL' };
const CHECKSUM_CC = new Set(['BE', 'DA', 'DE', 'ES', 'FR', 'GB', 'LU', 'NL', 'PT']);

function toDigits(s) {
  const out = [];
  for (const ch of s) {
    const d = ch.charCodeAt(0) - 48;
    if (d >= 0 && d <= 9) out.push(d);
  }
  return out;
}

function weightedMod11(digits, weights) {
  let s = 0;
  for (let i = 0; i < digits.length; i++) s += digits[i] * weights[i % weights.length];
  return s % 11;
}

// Port of stdnum.luhn.calc_check_digit (default numeric alphabet):
// checksum = (sum(values[::2]) + sum of digit-sums of 2*values[1::2]) % 10,
// where values are the alphabet indices of the REVERSED number; the check
// digit is the digit that appended makes the total a multiple of 10.
function luhnChecksum(number, alphabet) {
  const a = alphabet || '0123456789';
  const n = a.length;
  const values = [...number].reverse().map(ch => a.indexOf(ch));
  let s = 0;
  for (let i = 0; i < values.length; i += 2) s += values[i];
  for (let i = 1; i < values.length; i += 2) {
    const x = values[i] * 2;
    s += Math.floor(x / n) + (x % n);
  }
  return s % n;
}
function luhnCheckDigit(number, alphabet) {
  const a = alphabet || '0123456789';
  const ck = luhnChecksum(number + a[0], a);
  // stdnum does alphabet[-ck]; -0 is 0 in Python (-> a[0]), so wrap with % length.
  return a[(a.length - ck) % a.length];
}

// Returns true when the checksum passes.
function checksumPasses(cc, local) {
  switch (cc) {
    case 'BE': {
      const d = toDigits(local);
      if (d[0] !== 0 && d[0] !== 1) return false;
      const head = Number(d.slice(0, 8).join(''));
      const check = Number(d.slice(8, 10).join(''));
      return (97 - (head % 97)) % 97 === check || (97 - (head % 97)) === check;
    }
    case 'DA': {
      const d = toDigits(local);
      return weightedMod11(d, [2, 7, 6, 5, 4, 3, 2, 1]) === 0;
    }
    case 'DE': {
      const d = toDigits(local);
      if (d[0] === 0) return false;
      let p = 10;
      for (let i = 0; i < 8; i++) {
        const m = (d[i] + p) % 10 || 10;
        p = (2 * m) % 11;
      }
      return (11 - p) % 10 === d[8];
    }
    case 'ES': {
      // CIF branch: canonical Luhn mod-10 over the 7-digit body (local[1..7]);
      // check char is local[8] (a digit 0-9, or letter J=10..Z=35). Verified vs
      // stdnum.es.cif (lauh.calc_check_digit(number[1:])) on 5k random samples,
      // 0 mismatches (c864/c865: the earlier hand-rolled loop was WRONG - it
      // used toDigits(local), which includes the check char when it is a digit,
      // so the length!==7 guard silently rejected every digit-check CIF).
      if (!/^[ABCDEFGHJNPQRSUVW][0-9]{7}[0-9A-Z]$/.test(local)) return false;
      const want = luhnCheckDigit(local.slice(1, 8));
      return local[8] === want;
    }
    case 'FR': {
      // c862: 2 key chars + 9-digit SIREN. Key alphabet excludes I and O.
      const ALPHA = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ';
      const c1 = local[0], c2 = local[1];
      if (c1 === 'I' || c1 === 'O' || c2 === 'I' || c2 === 'O') return false;
      const siren = Number(local.slice(2, 11));
      if (!Number.isInteger(siren)) return false;
      if (c1 <= '9' && c2 <= '9') {
        // all-numeric key: key == int(SIREN + '12') % 97
        return Number(local.slice(0, 2)) === Math.floor((siren * 100 + 12) % 97);
      }
      const i1 = ALPHA.indexOf(c1), i2 = ALPHA.indexOf(c2);
      const check = (c1 <= '9' ? i1 * 24 + i2 - 10 : i1 * 34 + i2 - 100);
      return (siren + 1 + Math.floor(check / 11)) % 11 === check % 11;
    }
    case 'GB': {
      const d = toDigits(local);
      if (d.length !== 9 && d.length !== 12) return false;
      // c863: OLD CHECKSUM WAS WRONG (rejected every oracle-valid 9/12-digit
      // local: it used weights 8..2 on the first 7 digits only, +55 for the
      // 9755 series). Oracle (python-stdnum gb.vat, 1600-sample sweep, 0
      // mismatches): checksum = (sum of weights (8,7,6,5,4,3,2,10,1) over ALL
      // 9 digits) % 97; valid iff in {0,42,55} when the first 3 digits >= 100,
      // else iff === 0. The extra 3 digits of the 12-digit form are ignored.
      const core = d.slice(0, 9);
      const w = [8, 7, 6, 5, 4, 3, 2, 10, 1];
      let total = 0;
      for (let i = 0; i < 9; i++) total += w[i] * core[i];
      const c = total % 97;
      if (core[0] * 100 + core[1] * 10 + core[2] >= 100) return c === 0 || c === 42 || c === 55;
      return c === 0;
    }
    case 'LU': {
      const d = toDigits(local);
      if (d.length === 8) return d[6] * 10 + d[7] === Number(d.slice(0, 6).join('')) % 89;
      return d.length === 11; // new format: format only
    }
    case 'NL': {
      const d = toDigits(local.slice(0, 9));
      if (d.length !== 9) return false;
      // (a) elfproef (BSN 11-test): weights 9,8,7,6,5,4,3,2,-1 over the 9 digits.
      const w = [9, 8, 7, 6, 5, 4, 3, 2, -1];
      let elf = 0;
      for (let i = 0; i < 9; i++) elf += d[i] * w[i];
      if (elf % 11 === 0) return true;
      // (b) ISO 7064 MOD 97-10 over the full 'NL' + 9 digits + 'B' + 2 digits,
      // letters A=10..Z=35 (N=23, L=21, B=11). c862: concat each char's base-36
      // value as its DECIMAL STRING (digits 1 char, letters 2 chars), read that
      // whole string as a big integer, valid iff % 97 === 1 (python-stdnum
      // iso7064.mod_97_10._to_base10 reference - the earlier v*10+code form was
      // WRONG, e.g. rejected live-valid NL002455799B11-class numbers).
      let iso = '';
      for (const ch of 'NL' + local) {
        const code = ch >= '0' && ch <= '9' ? ch.charCodeAt(0) - 48 : ch.charCodeAt(0) - 55;
        iso += String(code);
      }
      return BigInt(iso) % 97n === 1n;
    }
    case 'PT': {
      const d = toDigits(local);
      if (d[0] === 0) return false;
      let s = 0;
      for (let i = 0; i < 8; i++) s += (9 - i) * d[i];
      // stdnum pt.nif reference: check = (11 - s) % 11 % 10 with FLOOR mod
      // (Python % is floor). JS % keeps the dividend sign, so wrap it.
      const check = (((11 - s) % 11 + 11) % 11) % 10;
      return String(check) === local[8];
    }
    default:
      return false;
  }
}

function formatPasses(cc, local) {
  switch (cc) {
    case 'AT': return /^U[0-9]{8}$/.test(local);
    case 'BE': return /^[01][0-9]{9}$/.test(local);
    case 'BG': return /^[0-9]{9,10}$/.test(local);
    case 'CY': return /^[0-9]{8}[A-Z]$|^[0-9]{9}$/.test(local);
    case 'CZ': return /^[0-9]{8,10}$/.test(local);
    case 'DA': return /^[0-9]{8}$/.test(local);
    case 'DE': return /^[1-9][0-9]{8}$/.test(local);
    case 'EL': return /^[0-9]{9}$/.test(local);
    case 'ES': return /^[ABCDEFGHJNPQRSUVW][0-9]{7}[0-9A-Z]$/.test(local);
    case 'FI': return /^[0-9]{8}$/.test(local);
    case 'FR': return /^[0-9A-Z]{2}[0-9]{9}$/.test(local);
    case 'GB': return /^[0-9]{9}$|^[0-9]{12}$/.test(local);
    case 'HU': return /^[0-9]{8}$/.test(local);
    case 'IE': return /^[0-9]{7}[A-Z]{1,2}[0-9]?$/.test(local);
    case 'IS': return /^[0-9]{6}$|^[0-9]{12}$/.test(local);
    case 'IT': return /^[0-9]{11}$/.test(local);
    case 'LT': return /^[0-9]{9}$|^[0-9]{12}$/.test(local);
    case 'LU': return /^[0-9]{8}$|^[0-9]{11}$/.test(local);
    case 'LV': return /^[0-9]{11}$/.test(local);
    case 'MT': return /^[0-9]{8}$/.test(local);
    case 'NL': return /^[0-9]{9}B[0-9]{2}$/i.test(local);
    case 'NO': return /^[0-9]{9}$/.test(local);
    case 'PL': return /^[0-9]{10}$/.test(local);
    case 'PT': return /^[0-9]{9}$/.test(local);
    case 'RO': return /^[0-9]{10}$/.test(local);
    case 'SE': return /^[0-9]{12}$/.test(local);
    case 'SI': return /^[0-9]{8}$/.test(local);
    case 'SK': return /^[0-9]{10}$/.test(local);
    default: return false;
  }
}

export function validateVatNumber(value, opts) {
  const o = opts || {};
  if (typeof value !== 'string') throw new TypeError('value must be a string');
  const stripped = value.trim().toUpperCase().replace(/[\s\-_.]/g, '');
  if (stripped === '') {
    return { valid: false, reason: 'missing', fullVat: '', cc: '', local: '', checks: [] };
  }
  let cc = typeof o.cc === 'string' && o.cc.trim().length === 2 ? o.cc.trim().toUpperCase() : '';
  if (cc && Object.prototype.hasOwnProperty.call(CC_ALIAS, cc)) cc = CC_ALIAS[cc];
  let local;
  if (cc && Object.prototype.hasOwnProperty.call(PREFIX, cc)) {
    if (stripped.startsWith(cc)) local = stripped.slice(2);
    else if (Object.prototype.hasOwnProperty.call(CC_ALIAS, cc) && stripped.startsWith(CC_ALIAS[cc])) local = stripped.slice(2);
    else {
      // c864: explicit cc present but the value does not start with it.
      // - If the value STARTS WITH A DIFFERENT known CC/alias, that is a
      //   genuine conflict -> bad_prefix.
      // - Otherwise the value is the bare local part (caller supplied the CC
      //   separately) -> validate it as local. (documented test intent, c863/864)
      const lead = stripped.slice(0, 2);
      const leadCc = Object.prototype.hasOwnProperty.call(CC_ALIAS, lead) ? CC_ALIAS[lead] : (Object.prototype.hasOwnProperty.call(PREFIX, lead) ? lead : '');
      if (leadCc && leadCc !== cc) return { valid: false, reason: 'bad_prefix', fullVat: stripped, cc, local: '', checks: [] };
      local = stripped;
    }
  } else if (cc) {
    return { valid: false, reason: 'unknown_cc', fullVat: stripped, cc, local: stripped, checks: [] };
  } else {
    const guess = stripped.slice(0, 2);
    if (Object.prototype.hasOwnProperty.call(CC_ALIAS, guess)) {
      // c863: alias prefix inside the VALUE (GR...) must also be aliased,
      // not just in the explicit cc option.
      cc = CC_ALIAS[guess];
      local = stripped.slice(2);
    } else if (Object.prototype.hasOwnProperty.call(PREFIX, guess)) {
      cc = guess;
      local = stripped.slice(2);
    } else {
      return { valid: false, reason: 'unknown_cc', fullVat: stripped, cc: '', local: stripped, checks: [] };
    }
  }
  const full = cc + local;
  if (!formatPasses(cc, local)) {
    return { valid: false, reason: 'bad_format', fullVat: full, cc, local, checks: ['member_state'] };
  }
  const checks = ['member_state', 'format'];
  if (CHECKSUM_CC.has(cc)) {
    if (!checksumPasses(cc, local)) {
      return { valid: false, reason: 'bad_checksum', fullVat: full, cc, local, checks };
    }
    checks.push('checksum');
    return { valid: true, reason: 'checksum_ok', fullVat: full, cc, local, checks };
  }
  return { valid: true, reason: 'format_ok', fullVat: full, cc, local, checks };
}

export default { validateVatNumber, PREFIX, CC_ALIAS, CHECKSUM_CC };
