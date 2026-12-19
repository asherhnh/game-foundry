export type ExpressionValue = number | boolean;
export type ExpressionScope = Record<string, ExpressionValue>;

type Token =
  | { type: "number"; value: number }
  | { type: "identifier"; value: string }
  | { type: "operator"; value: string }
  | { type: "eof"; value: "" };

type AstNode =
  | { type: "literal"; value: number }
  | { type: "identifier"; name: string }
  | { type: "unary"; operator: string; argument: AstNode }
  | { type: "binary"; operator: string; left: AstNode; right: AstNode }
  | { type: "ternary"; condition: AstNode; whenTrue: AstNode; whenFalse: AstNode }
  | { type: "call"; name: string; args: AstNode[] };

export type CompiledExpression = {
  source: string;
  identifiers: Set<string>;
  functions: Set<string>;
  evaluate: (scope: ExpressionScope) => ExpressionValue;
};

const FUNCTIONS: Record<string, (...args: number[]) => number> = {
  min: (...args) => Math.min(...args),
  max: (...args) => Math.max(...args),
  clamp: (value, minimum, maximum) => Math.min(maximum, Math.max(minimum, value)),
  floor: (value) => Math.floor(value),
  ceil: (value) => Math.ceil(value),
  round: (value) => Math.round(value),
  abs: (value) => Math.abs(value),
  pow: (value, exponent) => value ** exponent,
  sqrt: (value) => Math.sqrt(value),
  exp: (value) => Math.exp(value),
  if: (condition, whenTrue, whenFalse) => (condition ? whenTrue : whenFalse)
};

export const SYSTEM_EXPRESSION_FUNCTIONS = Object.keys(FUNCTIONS);

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  while (index < source.length) {
    const char = source[index];
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (/[0-9.]/.test(char)) {
      const match = /^(?:\d+(?:\.\d*)?|\.\d+)/.exec(source.slice(index));
      if (!match) throw new Error(`无法解析数字：${source.slice(index)}`);
      const value = Number(match[0]);
      if (!Number.isFinite(value)) throw new Error(`数字无效：${match[0]}`);
      tokens.push({ type: "number", value });
      index += match[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(char)) {
      const match = /^[A-Za-z_][A-Za-z0-9_]*/.exec(source.slice(index))!;
      tokens.push({ type: "identifier", value: match[0] });
      index += match[0].length;
      continue;
    }
    const pair = source.slice(index, index + 2);
    if ([">=", "<=", "==", "!=", "&&", "||"].includes(pair)) {
      tokens.push({ type: "operator", value: pair });
      index += 2;
      continue;
    }
    if ("+-*/%^?:(),><=!".includes(char)) {
      tokens.push({ type: "operator", value: char });
      index += 1;
      continue;
    }
    throw new Error(`公式包含不支持的字符“${char}”。`);
  }
  tokens.push({ type: "eof", value: "" });
  return tokens;
}

const PRECEDENCE: Record<string, number> = {
  "||": 1,
  "&&": 2,
  "==": 3,
  "!=": 3,
  ">": 4,
  ">=": 4,
  "<": 4,
  "<=": 4,
  "+": 5,
  "-": 5,
  "*": 6,
  "/": 6,
  "%": 6,
  "^": 7
};

class Parser {
  private cursor = 0;
  readonly identifiers = new Set<string>();
  readonly functions = new Set<string>();

  constructor(private readonly tokens: Token[]) {}

  parse(): AstNode {
    const expression = this.parseTernary();
    if (this.peek().type !== "eof") {
      throw new Error(`公式在“${String(this.peek().value)}”附近存在多余内容。`);
    }
    return expression;
  }

  private peek(): Token {
    return this.tokens[this.cursor];
  }

  private consume(): Token {
    return this.tokens[this.cursor++];
  }

  private matchOperator(value: string): boolean {
    const token = this.peek();
    if (token.type === "operator" && token.value === value) {
      this.cursor += 1;
      return true;
    }
    return false;
  }

  private expectOperator(value: string): void {
    if (!this.matchOperator(value)) throw new Error(`公式缺少“${value}”。`);
  }

  private parseTernary(): AstNode {
    const condition = this.parseBinary(1);
    if (!this.matchOperator("?")) return condition;
    const whenTrue = this.parseTernary();
    this.expectOperator(":");
    const whenFalse = this.parseTernary();
    return { type: "ternary", condition, whenTrue, whenFalse };
  }

  private parseBinary(minimumPrecedence: number): AstNode {
    let left = this.parseUnary();
    while (true) {
      const token = this.peek();
      if (token.type !== "operator" || !(token.value in PRECEDENCE)) break;
      const precedence = PRECEDENCE[token.value];
      if (precedence < minimumPrecedence) break;
      this.consume();
      const right = this.parseBinary(token.value === "^" ? precedence : precedence + 1);
      left = { type: "binary", operator: token.value, left, right };
    }
    return left;
  }

  private parseUnary(): AstNode {
    const token = this.peek();
    if (token.type === "operator" && ["+", "-", "!"].includes(token.value)) {
      this.consume();
      return { type: "unary", operator: token.value, argument: this.parseUnary() };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): AstNode {
    const token = this.consume();
    if (token.type === "number") return { type: "literal", value: token.value };
    if (token.type === "identifier") {
      if (this.matchOperator("(")) {
        if (!(token.value in FUNCTIONS)) throw new Error(`未知公式函数：${token.value}`);
        this.functions.add(token.value);
        const args: AstNode[] = [];
        if (!this.matchOperator(")")) {
          do {
            args.push(this.parseTernary());
          } while (this.matchOperator(","));
          this.expectOperator(")");
        }
        return { type: "call", name: token.value, args };
      }
      this.identifiers.add(token.value);
      return { type: "identifier", name: token.value };
    }
    if (token.type === "operator" && token.value === "(") {
      const expression = this.parseTernary();
      this.expectOperator(")");
      return expression;
    }
    throw new Error(`公式在此处缺少表达式：${String(token.value)}`);
  }
}

function truthy(value: ExpressionValue): boolean {
  return typeof value === "boolean" ? value : value !== 0 && Number.isFinite(value);
}

function numeric(value: ExpressionValue): number {
  return typeof value === "number" ? value : value ? 1 : 0;
}

function evaluateAst(node: AstNode, scope: ExpressionScope): ExpressionValue {
  if (node.type === "literal") return node.value;
  if (node.type === "identifier") {
    if (!(node.name in scope)) throw new Error(`公式引用了不存在的变量：${node.name}`);
    return scope[node.name];
  }
  if (node.type === "unary") {
    const value = evaluateAst(node.argument, scope);
    if (node.operator === "!") return !truthy(value);
    return node.operator === "-" ? -numeric(value) : numeric(value);
  }
  if (node.type === "binary") {
    const left = evaluateAst(node.left, scope);
    const right = evaluateAst(node.right, scope);
    if (node.operator === "&&") return truthy(left) && truthy(right);
    if (node.operator === "||") return truthy(left) || truthy(right);
    if (node.operator === "==") return numeric(left) === numeric(right);
    if (node.operator === "!=") return numeric(left) !== numeric(right);
    const a = numeric(left);
    const b = numeric(right);
    if (node.operator === ">") return a > b;
    if (node.operator === ">=") return a >= b;
    if (node.operator === "<") return a < b;
    if (node.operator === "<=") return a <= b;
    if (node.operator === "+") return a + b;
    if (node.operator === "-") return a - b;
    if (node.operator === "*") return a * b;
    if (node.operator === "/") return a / b;
    if (node.operator === "%") return a % b;
    if (node.operator === "^") return a ** b;
  }
  if (node.type === "ternary") {
    return truthy(evaluateAst(node.condition, scope))
      ? evaluateAst(node.whenTrue, scope)
      : evaluateAst(node.whenFalse, scope);
  }
  if (node.type === "call") {
    const fn = FUNCTIONS[node.name];
    return fn(...node.args.map((arg) => numeric(evaluateAst(arg, scope))));
  }
  throw new Error("无法计算公式。");
}

export function compileExpression(source: string): CompiledExpression {
  const normalized = source.trim();
  if (!normalized) throw new Error("公式不能为空。");
  if (normalized.length > 500) throw new Error("公式过长；请拆成命名寄存器或派生属性。");
  const parser = new Parser(tokenize(normalized));
  const ast = parser.parse();
  return {
    source: normalized,
    identifiers: parser.identifiers,
    functions: parser.functions,
    evaluate(scope) {
      const result = evaluateAst(ast, scope);
      if (typeof result === "number" && !Number.isFinite(result)) {
        throw new Error(`公式“${normalized}”产生非有限数值。`);
      }
      return result;
    }
  };
}
