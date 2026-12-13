export function calculateExpression(expression) {
  const source = String(expression || '').replace(/\s+/g, '');
  if (!source || source.length > 128) throw new Error('INVALID_EXPRESSION');

  const tokens = [];
  const tokenPattern = /\d+(?:\.\d*)?|\.\d+|[()+\-*/]/y;
  let position = 0;
  while (position < source.length) {
    tokenPattern.lastIndex = position;
    const match = tokenPattern.exec(source);
    if (!match) throw new Error('INVALID_EXPRESSION');
    tokens.push(match[0]);
    position = tokenPattern.lastIndex;
  }

  let cursor = 0;
  const parseExpression = () => {
    let value = parseTerm();
    while (tokens[cursor] === '+' || tokens[cursor] === '-') {
      const operator = tokens[cursor++];
      const right = parseTerm();
      value = operator === '+' ? value + right : value - right;
    }
    return value;
  };
  const parseTerm = () => {
    let value = parseUnary();
    while (tokens[cursor] === '*' || tokens[cursor] === '/') {
      const operator = tokens[cursor++];
      const right = parseUnary();
      if (operator === '/' && right === 0) throw new Error('DIVISION_BY_ZERO');
      value = operator === '*' ? value * right : value / right;
    }
    return value;
  };
  const parseUnary = () => {
    if (tokens[cursor] === '+') {
      cursor += 1;
      return parseUnary();
    }
    if (tokens[cursor] === '-') {
      cursor += 1;
      return -parseUnary();
    }
    return parsePrimary();
  };
  const parsePrimary = () => {
    const token = tokens[cursor++];
    if (token === '(') {
      const value = parseExpression();
      if (tokens[cursor++] !== ')') throw new Error('INVALID_EXPRESSION');
      return value;
    }
    if (!token || !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(token)) {
      throw new Error('INVALID_EXPRESSION');
    }
    return Number(token);
  };

  const result = parseExpression();
  if (cursor !== tokens.length || !Number.isFinite(result)) {
    throw new Error('INVALID_EXPRESSION');
  }
  return result;
}
