export class LabRunContractError extends Error {
  readonly code: "invalid-request" | "invalid-source" | "invalid-payload";
  readonly status: number;

  constructor(code: LabRunContractError["code"], message: string) {
    super(message);
    this.name = "LabRunContractError";
    this.code = code;
    this.status = code === "invalid-request" ? 400 : 409;
  }
}
