import { useEffect, useRef, useState } from "react";
import Modal from "./Modal";
import { useAppDispatch, useAppSelector } from "@/client/redux/hooks";
import { closeImportDeckModal } from "@/client/redux/modalsSlice";
import axios from "@/client/utils/http";
import { isAxiosError } from "axios";
import { useRouter } from "next/navigation";
import { Button } from "@/client/ui/button";
import { Input } from "@/client/ui/input";
import { useAuth } from "@/client/hooks/useAuth";
import CardImage from "../Card/CardImage";
import { parseToolboxDeckId } from "@/shared/parseToolboxDeckId";
import type { LtbConnectionStatus } from "@/shared/interfaces/LtbUser";
import type { ToolboxDeckResponse } from "@/shared/interfaces/DeckResponse";
import { fetchToolboxDeck, importToolboxDeck } from "@/client/utils/toolboxDeck";
import { getApiErrorMessage } from "@/client/utils/apiError";
import { InlineStatus } from "@/client/ui/inline-status";
import LoadingState from "../LoadingState";
import PublicModalForm, { publicModalFieldClassName, publicModalInputClassName, publicModalLabelClassName } from "../PublicModalForm";
import PublicFormSubmitButton from "../PublicFormSubmitButton";
import PublicModalHeader from "../PublicModalHeader";

const ModalConstants = {
  LoadingText: "Loading...",
  DeckIdLabelText: "Toolbox deck ID or URL",
  HelpBlurb: "Find your deck on the",
  HelpLinkText: "Legions ToolBox Website",
  TitleText: "Import Deck from Toolbox",
  GeneratePreviewText: "Generate Preview",
  ImportButtonText: "Import Deck To Battleground",
}

function isApiError(err: unknown, status: number, code: string): boolean {
  return isAxiosError(err)
    && err.response?.status === status
    && !!err.response.data
    && typeof err.response.data === "object"
    && (err.response.data as { error?: string }).error === code;
}

export default function PreviewDeckModal() {
  const router = useRouter();
  const dispatch = useAppDispatch();
  const modalsState = useAppSelector((state) => state.modalsState);
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const { importDeckModalOpen } = modalsState;
  const [error, setError] = useState("");
  const [deckId, setDeckId] = useState("");
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState("");
  const [statusLoading, setStatusLoading] = useState(false);
  const [ltbStatus, setLtbStatus] = useState<LtbConnectionStatus | "loading">("loading");
  const [ltbLogin, setLtbLogin] = useState("");
  const [loginInput, setLoginInput] = useState("");
  const [passwordInput, setPasswordInput] = useState("");
  const [editingLogin, setEditingLogin] = useState(false);
  const [deck, setDeck] = useState<ToolboxDeckResponse | null>(null);
  const [importing, setImporting] = useState(false);
  const previewRequest = useRef<AbortController | null>(null);

  const handleDeckError = (err: unknown, fallback: string) => {
    if (isApiError(err, 401, "ltb_credentials_rejected") || isApiError(err, 409, "ltb_not_connected")) {
      setLtbStatus(isApiError(err, 401, "ltb_credentials_rejected") ? "invalid" : "none");
      setDeck(null);
    }
    setError(getApiErrorMessage(err, fallback));
  };

  const handleConnect = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    setNotice("");
    try {
      const res = await axios.post("/api/ltb/connect", { login: loginInput.trim() });
      setLtbLogin(res.data.ltbLogin || loginInput.trim());
      setLtbStatus("pending");
      setEditingLogin(false);
      setPasswordInput("");
      setNotice(res.data.message || "Check the email on your Legions Toolbox account for an application password.");
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Could not request an application password."));
    } finally {
      setLoading(false);
    }
  }

  const handleResend = async () => {
    if (!ltbLogin) {
      setEditingLogin(true);
      return;
    }
    setLoading(true);
    setError("");
    setNotice("");
    try {
      const res = await axios.post("/api/ltb/connect", { login: ltbLogin });
      setLtbStatus("pending");
      setNotice(res.data.message || "Check the email on your Legions Toolbox account for an application password.");
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Could not request an application password."));
    } finally {
      setLoading(false);
    }
  }

  const handleVerify = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    setNotice("");
    try {
      const res = await axios.post("/api/ltb/verify", { applicationPassword: passwordInput });
      setLtbStatus("connected");
      setLtbLogin(res.data.ltbLogin || ltbLogin);
      setPasswordInput("");
      setEditingLogin(false);
      setNotice("");
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Could not verify the application password."));
    } finally {
      setLoading(false);
    }
  }

  const resetForm = () => {
    setNotice("");
    setLtbStatus("loading");
    setLtbLogin("");
    setLoginInput("");
    setPasswordInput("");
    setEditingLogin(false);
    setError("");
    setDeckId("");
    setLoading(false);
    setDeck(null);
    previewRequest.current?.abort();
  };

  const handleClose = () => {
    if (importing) return;
    resetForm();
    dispatch(closeImportDeckModal());
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (importing) return;
    setLoading(true);
    setDeck(null);
    setError("");
    const parsedDeckId = parseToolboxDeckId(deckId);
    if (!parsedDeckId) {
      setError("Enter a deck ID or a Legions Toolbox deck URL.");
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    previewRequest.current = controller;
    try {
      const preview = await fetchToolboxDeck(parsedDeckId, controller.signal);
      if (!controller.signal.aborted) setDeck(preview);
    } catch (err: unknown) {
      if (!controller.signal.aborted) handleDeckError(err, "Could not preview this deck.");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  };

  const {
    LoadingText,
    DeckIdLabelText,
    HelpBlurb,
    HelpLinkText,
    TitleText,
    GeneratePreviewText,
    ImportButtonText,
  } = ModalConstants;

  const handleImportDeckClick = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();

    if (!deck || importing || !isAuthenticated || deck.id !== parseToolboxDeckId(deckId)) return;
    setImporting(true);
    setError("");
    try {
      const saved = await importToolboxDeck(deck.id);
      router.push("/decks/" + saved._id);
      resetForm();
      dispatch(closeImportDeckModal());
    } catch (err: unknown) {
      handleDeckError(err, "Could not import this deck.");
    } finally {
      setImporting(false);
    }
  };

  const renderDeckPreview = () => deck && (
    <div className="mt-8 min-w-0 break-words">
      <h4 className="text-xl font-semibold text-white mb-3">Deck Preview</h4>
      <div className="text-gray-300 mb-4 space-y-1">
        <div><span className="font-medium text-white">Name:</span> {deck.name}</div>
        <div><span className="font-medium text-white">Id:</span> {deck.id}</div>
      </div>

      <div className="sticky top-0 z-10 py-2">
        <Button
          onClick={handleImportDeckClick}
          disabled={importing}
          aria-busy={importing}
          className="h-auto min-h-11 w-full whitespace-normal border border-sky-200/45 bg-[#246fb8] py-3 text-base font-semibold text-white shadow-[0_0_14px_rgba(79,169,255,.22)] transition hover:bg-[#338de0]"
        >
          {importing ? "Importing deck..." : ImportButtonText}
        </Button>
      </div>

      <div>
        <span className="block text-white font-medium mb-3">Cards:</span>
        <div className="flex flex-wrap gap-2">
          {deck.cards_in_deck.map((card, index) => (
            <div key={`${card.id ?? 'card'}-${index}`} className="w-[90px] h-[120px] relative">
              <CardImage
                src={card.thumb || card.image}
                alt={`Card ${index + 1}`}
                className="w-24 h-32 object-cover rounded-lg border border-white/20"
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );

  const renderModalContent = () => {
    if (!isAuthenticated) return <p>Sign in to connect a Legions Toolbox account and import decks.</p>;
    if (ltbStatus === "connected") return renderDeckForm();
    const showPassword = !editingLogin && (ltbStatus === "pending" || ltbStatus === "invalid");
    const description = showPassword
      ? ltbStatus === "invalid" ? "Your application password was rejected or revoked. Enter a new one or request another email." : "Check the email for " + ltbLogin + ". Use the application password from Toolbox, not your account password."
      : "Enter your Toolbox username or email. Toolbox will email you an application password to import your own decks.";
    return (
      <PublicModalForm description={description}>
        <form onSubmit={showPassword ? handleVerify : handleConnect} className="space-y-5">
          <div className={publicModalFieldClassName}>
            <label htmlFor="ltb-input" className={publicModalLabelClassName}>
              {showPassword ? "Application password" : "Toolbox username or email"}
            </label>
            <Input key={showPassword ? "password" : "login"} id="ltb-input" required autoFocus
              className={publicModalInputClassName} type={showPassword ? "password" : "text"}
              autoComplete={showPassword ? "off" : "username"}
              value={showPassword ? passwordInput : loginInput}
              onChange={e => (showPassword ? setPasswordInput : setLoginInput)(e.target.value)} />
          </div>
          {error && <InlineStatus variant="error">{error}</InlineStatus>}
          {notice && <InlineStatus variant="success">{notice}</InlineStatus>}
          <PublicFormSubmitButton loading={loading} loadingLabel="Connecting...">
            {showPassword ? "Connect account" : "Email application password"}
          </PublicFormSubmitButton>
          {showPassword && <div className="flex flex-wrap justify-between gap-3">
            <button type="button" disabled={loading} className="text-sky-200 underline" onClick={handleResend}>Email a new password</button>
            <button type="button" disabled={loading} className="text-sky-200 underline" onClick={() => {
              setEditingLogin(true);
              setLoginInput(ltbLogin);
              setPasswordInput("");
              setError("");
              setNotice("");
            }}>Use a different account</button>
          </div>}
        </form>
      </PublicModalForm>
    );
  };

  const renderDeckForm = () => (
    <PublicModalForm
      description="Paste a deck ID or URL to preview a deck owned by your connected account."
      afterForm={renderDeckPreview()}
    >
      <form onSubmit={handleSubmit} className="space-y-6">
        <div className={publicModalFieldClassName}>
          <label htmlFor="toolbox-deck-id" className={publicModalLabelClassName}>{DeckIdLabelText}</label>
          <Input
            id="toolbox-deck-id"
            type="text"
            value={deckId}
            disabled={importing}
            onChange={(e) => {
              setDeckId(e.target.value);
              setDeck(null);
              setError("");
            }}
            placeholder="4938 or a deck URL"
            name="deckId"
            autoComplete="on"
            autoFocus
            className={publicModalInputClassName}
            required
          />
          <div className="bg-gradient-to-r from-purple-500/10 to-blue-500/10 border border-purple-500/20 rounded-xl p-4">
            <p className="text-sm text-gray-300">
              {HelpBlurb} {" "}
              <a
                href="https://legionstoolbox.com/decks"
                target="_blank"
                className="text-blue-400 hover:text-blue-300 underline font-medium transition-colors duration-200"
              >
                {HelpLinkText}
              </a>
            </p>
          </div>
        </div>

        {error && <InlineStatus variant="error">{error}</InlineStatus>}

        <PublicFormSubmitButton loading={loading || importing} loadingLabel={importing ? "Saving..." : "Generating preview…"}>
          {GeneratePreviewText}
        </PublicFormSubmitButton>
      </form>
    </PublicModalForm>
  )
  useEffect(() => {
    if (!importDeckModalOpen || authLoading) return;
    if (!isAuthenticated) {
      setLtbStatus("none");
      setStatusLoading(false);
      return;
    }
    let cancelled = false;
    setStatusLoading(true);
    axios.get("/api/ltb/status")
      .then((res) => {
        if (cancelled) return;
        setLtbStatus(res.data.status ?? "none");
        setLtbLogin(res.data.ltbLogin ?? "");
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLtbStatus("none");
        setError(getApiErrorMessage(err, "Could not check the Toolbox connection."));
      })
      .finally(() => {
        if (!cancelled) setStatusLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [importDeckModalOpen, isAuthenticated, authLoading]);
  return (
    <Modal
      open={importDeckModalOpen !== false}
      closeModal={handleClose}
      modalHeader={<PublicModalHeader title={ltbStatus === "connected" ? TitleText : "Connect Legions Toolbox Account"} icon="import" onClose={handleClose} closeLabel="Close deck import" />}
      modalContent={loading || authLoading || statusLoading || ltbStatus === "loading" ? <LoadingState label={LoadingText} className="min-h-64 border-white/20 bg-white/10" /> : renderModalContent()}
    />
  )
}
