import axios from "axios";
import { MongoError } from "mongodb";

export type LtbMode = "account" | "localhost";
export type LtbStage = "configuration" | "reserve_request" | "request_password" | "save_pending_login"
  | "verify_password" | "encrypt_password" | "save_password";

// Never include free-form exception fields, request details, headers or response bodies.
const transportCodes = new Set([
  "ECONNABORTED", "ETIMEDOUT", "ECONNREFUSED", "ECONNRESET", "EPIPE", "ENOTFOUND",
  "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH", "EPROTO", "ERR_NETWORK", "ERR_INVALID_CHAR",
  "CERT_HAS_EXPIRED", "ERR_TLS_CERT_ALTNAME_INVALID", "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "SELF_SIGNED_CERT_IN_CHAIN", "DEPTH_ZERO_SELF_SIGNED_CERT",
]);
const mongoTypes = new Set([
  "MongoServerError", "MongoNetworkError", "MongoNetworkTimeoutError", "MongoServerSelectionError",
  "MongoOperationTimeoutError", "MongoWriteConcernError",
]);

function responseFormat(data: unknown) {
  if (data == null || data === "") return "empty";
  if (typeof data === "string") return /^\s*<(?:!doctype html|html)\b/i.test(data) ? "html" : "text";
  if (Array.isArray(data)) return "array";
  return typeof data === "object" ? "object" : "primitive";
}

// Keep the diagnostic metadata when a successful HTTP response fails the Toolbox contract.
export class UnexpectedLtbResponse extends Error {
  readonly responseFormat: string;

  constructor(readonly status: number, data: unknown) {
    super("Unexpected Toolbox response");
    this.responseFormat = responseFormat(data);
  }
}

function failureDetails(error: unknown) {
  if (error instanceof MongoError) {
    return {
      errorType: mongoTypes.has(error.name) ? error.name : "MongoError",
      dbCode: typeof error.code === "number" ? error.code : undefined,
    };
  }
  if (error instanceof UnexpectedLtbResponse) {
    return { errorType: "unexpected_response", httpStatus: error.status, responseFormat: error.responseFormat };
  }
  if (axios.isAxiosError(error) && error.response) {
    const { status, data } = error.response;
    return { errorType: "http", httpStatus: typeof status === "number" ? status : undefined, responseFormat: responseFormat(data) };
  }
  const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
  if (typeof code === "string" && transportCodes.has(code)) return { errorType: "transport", code };
  return { errorType: axios.isAxiosError(error) ? "transport" : "unknown" };
}

export function logLtbFailure(mode: LtbMode, stage: LtbStage, startedAt: number, error: unknown) {
  console.error(JSON.stringify({
    event: "ltb_handshake_failed", mode, stage,
    durationMs: Math.round(performance.now() - startedAt),
    ...failureDetails(error),
  }));
}
