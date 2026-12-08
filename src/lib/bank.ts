// Catches typos in BANK_DETAILS (e.g. a 7-digit sort code) before a customer tries to pay.
// UK sort codes have 6 digits and account numbers have 8.

function numberAfter(label: RegExp, text: string): string | null {
  const m = text.match(new RegExp(label.source + String.raw`\s*(?:no\.?|number)?\s*[:#\-]?\s*(\d[\d\s-]*\d)`, 'i'));
  return m ? m[1].replace(/\D/g, '') : null;
}

export function bankDetailsProblems(details: string): string[] {
  const text = details.trim();
  if (!text) return ['BANK_DETAILS is not set, so bank transfer customers will be told "[ADD YOUR BANK DETAILS]".'];

  const problems: string[] = [];
  const sortCode = numberAfter(/sort\s*code/, text);
  const account = numberAfter(/(?:account|acc|a\/c)/, text);

  if (sortCode === null) problems.push('Couldn\'t find a sort code in BANK_DETAILS (expected something like "Sort code: 12-34-56").');
  else if (sortCode.length !== 6)
    problems.push(`The sort code in BANK_DETAILS has ${sortCode.length} digits, but UK sort codes have 6.`);

  if (account === null) problems.push('Couldn\'t find an account number in BANK_DETAILS (expected something like "Account: 12345678").');
  else if (account.length !== 8)
    problems.push(`The account number in BANK_DETAILS has ${account.length} digits, but UK account numbers have 8.`);

  return problems;
}
