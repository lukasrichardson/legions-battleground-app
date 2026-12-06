"use client";

import { useEffect, useState } from "react";
import axios from "axios";
import { LtbConnectionStatus } from "@/shared/interfaces/LtbUser";

function messageFromUnknown(err: unknown, fallback: string): string {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data;
    if (typeof data === "string" && data.trim()) return data;
    if (data && typeof data === "object" && "message" in data && typeof (data as { message?: unknown }).message === "string") {
      return (data as { message: string }).message;
    }
    return err.message || fallback;
  }
  if (err instanceof Error) return err.message;
  return fallback;
}

export default function DevToolboxConnect() {
  const [status, setStatus] = useState<LtbConnectionStatus>("none");
  const [ltbLogin, setLtbLogin] = useState("");
  const [loginInput, setLoginInput] = useState("");
  const [passwordInput, setPasswordInput] = useState("");
  const [editingLogin, setEditingLogin] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);

  const refresh = () => {
    return axios.get("/api/ltb/dev/status").then((res) => {
      setStatus(res.data.status ?? "none");
      setLtbLogin(res.data.ltbLogin ?? "");
    });
  };

  useEffect(() => {
    let cancelled = false;
    refresh()
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(messageFromUnknown(err, "Could not check the Toolbox connection."));
      })
      .finally(() => {
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const connect = async (login: string) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await axios.post("/api/ltb/dev/connect", { login });
      setLtbLogin(res.data.ltbLogin || login);
      setStatus("pending");
      setEditingLogin(false);
      setPasswordInput("");
      setNotice(res.data.message || "Check the email on your Legions Toolbox account for an application password.");
    } catch (err: unknown) {
      setError(messageFromUnknown(err, "Could not request an application password."));
    } finally {
      setBusy(false);
    }
  };

  const verify = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await axios.post("/api/ltb/dev/verify", { applicationPassword: passwordInput });
      setStatus("connected");
      setLtbLogin(res.data.ltbLogin || ltbLogin);
      setPasswordInput("");
    } catch (err: unknown) {
      setError(messageFromUnknown(err, "Could not verify the application password."));
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await axios.delete("/api/ltb/dev/disconnect");
      setStatus("none");
      setLtbLogin("");
      setLoginInput("");
      setPasswordInput("");
      setEditingLogin(false);
    } catch (err: unknown) {
      setError(messageFromUnknown(err, "Could not disconnect."));
    } finally {
      setBusy(false);
    }
  };

  const showPassword = !editingLogin && (status === "pending" || status === "invalid");

  if (!loaded) return null;

  return (
    <div className="flex flex-col gap-1 text-xs text-black">
      {status === "connected" && ltbLogin && !editingLogin ? (
        <div className="flex flex-col gap-1">
          <span>Toolbox: {ltbLogin}</span>
          <button type="button" onClick={disconnect} disabled={busy} className="text-left underline">
            Disconnect Toolbox
          </button>
        </div>
      ) : showPassword ? (
        <form className="flex flex-col gap-1" onSubmit={verify}>
          <p>
            {status === "invalid"
              ? "That application password was rejected or revoked."
              : `Check the email for ${ltbLogin}.`}
          </p>
          <input
            type="password"
            value={passwordInput}
            onChange={(event) => setPasswordInput(event.target.value)}
            placeholder="Application password"
            className="border border-black/20 px-1 py-0.5"
            autoComplete="off"
            required
          />
          <button type="submit" disabled={busy} className="text-left underline">
            Save password
          </button>
          <button type="button" disabled={busy} className="text-left underline" onClick={() => connect(ltbLogin)}>
            Email a new password
          </button>
          <button
            type="button"
            className="text-left underline"
            onClick={() => {
              setEditingLogin(true);
              setLoginInput(ltbLogin);
              setError("");
              setNotice("");
            }}
          >
            Use a different account
          </button>
        </form>
      ) : (
        <div className="flex flex-col gap-1">
          <button type="button" onClick={() => setEditingLogin(true)} className="text-left">
            Connect Toolbox account
          </button>
          {editingLogin && (
            <form
              className="flex flex-col gap-1"
              onSubmit={(event) => {
                event.preventDefault();
                connect(loginInput.trim());
              }}
            >
              <input
                value={loginInput}
                onChange={(event) => setLoginInput(event.target.value)}
                placeholder="Toolbox username or email"
                className="border border-black/20 px-1 py-0.5"
                autoComplete="username"
                required
              />
              <button type="submit" disabled={busy} className="text-left underline">
                Email application password
              </button>
            </form>
          )}
        </div>
      )}

      {notice && <p>{notice}</p>}
      {error && <p className="text-red-700">{error}</p>}
    </div>
  );
}
