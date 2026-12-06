import axios from "axios";
import { stripAppPasswordSpaces } from "./ltbCredentials.util";

const LTB_USER_AGENT = "Legions-Battleground-Server/1.0.0";

export function ltbApiBase(): string {
  const configured = process.env.LTB_API_BASE || "https://api.legionstoolbox.com/wp-json/lraw/v1";
  return configured.replace(/\/$/, "");
}

export function ltbAuthorizationHeader(login: string, applicationPassword: string): string {
  const token = Buffer.from(`${login}:${stripAppPasswordSpaces(applicationPassword)}`, "utf8").toString("base64");
  return `Basic ${token}`;
}

export function assertLtbHandshakeConfigured(): void {
  if (!process.env.LTB_HANDSHAKE_SECRET) {
    throw new Error("LTB_HANDSHAKE_SECRET environment variable is required");
  }
}

export async function requestLtbApplicationPassword(login: string) {
  assertLtbHandshakeConfigured();
  return axios.post(
    `${ltbApiBase()}/auth/application-password`,
    { login },
    {
      headers: {
        "User-Agent": LTB_USER_AGENT,
        "Content-Type": "application/json",
        "X-Battleground-Key": process.env.LTB_HANDSHAKE_SECRET,
      },
      timeout: 10000,
    }
  );
}

export async function verifyLtbCredentials(login: string, applicationPassword: string) {
  return axios.get(`${ltbApiBase()}/auth/verify`, {
    headers: {
      "User-Agent": LTB_USER_AGENT,
      Accept: "application/json",
      Authorization: ltbAuthorizationHeader(login, applicationPassword),
    },
    timeout: 10000,
  });
}
