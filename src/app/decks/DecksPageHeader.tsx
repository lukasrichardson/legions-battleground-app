import axios from "@/client/utils/http";
import type { LtbConnectionStatus } from "@/shared/interfaces/LtbUser";
import { useEffect, useState } from "react";
import CreateDeckModal from "../components/Modals/CreateDeckModal";
import { useAppDispatch, useAppSelector } from "@/client/redux/hooks";
import { openImportDeckModal } from "@/client/redux/modalsSlice";
import { useRouter } from "next/navigation";
import AppIcon from "@/app/components/AppIcon";
import ActionCard from "@/app/components/ActionCard";
import PageHeader from "@/app/components/PageHeader";
import { useUiVariant } from "../components/arena/uiVariant";

export default function DecksPageHeader() {
  const router = useRouter();
  const dispatch = useAppDispatch();
  const [createDeckModalOpen, setCreateDeckModalOpen] = useState(false);
  const variant = useUiVariant();

  const importDeckModalOpen = useAppSelector((state) => state.modalsState.importDeckModalOpen);
  const [ltbStatus, setLtbStatus] = useState<LtbConnectionStatus>("none");
  const [ltbLogin, setLtbLogin] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const [disconnectError, setDisconnectError] = useState("");

  useEffect(() => {
    if (importDeckModalOpen) return;
    let cancelled = false;
    axios.get("/api/ltb/status")
      .then((res) => {
        if (cancelled) return;
        setLtbStatus(res.data.status ?? "none");
        setLtbLogin(res.data.ltbLogin ?? null);
      })
      .catch(() => {
        if (cancelled) return;
        setLtbStatus("none");
        setLtbLogin(null);
      });
    return () => {
      cancelled = true;
    };
  }, [importDeckModalOpen]);

  const handleDisconnect = async () => {
    setDisconnecting(true);
    setDisconnectError("");
    try {
      await axios.delete("/api/ltb/disconnect");
      setLtbStatus("none");
      setLtbLogin(null);
    } catch {
      setDisconnectError("Could not disconnect the Toolbox account. Try again.");
    } finally {
      setDisconnecting(false);
    }
  }

  const handleCreateDeck = () => {
    setCreateDeckModalOpen(true);
  }

  const handleImportDeck = () => {
    dispatch(openImportDeckModal());
  }

  const handleBrowseDecks = () => {
    router.push("/browse");
  }

  return (
    <div className="mb-3">
      <PageHeader variant={variant} className="hidden md:block" title="Your Decks" description="Create, import, and manage the decks you bring to the battleground." />
      {ltbStatus === "connected" && ltbLogin && (
        <div className="mb-3 flex flex-col items-center gap-1">
          <div className="flex items-center justify-center gap-3 text-sm text-gray-300">
            <span>Toolbox: {ltbLogin}</span>
            <button
              type="button"
              onClick={handleDisconnect}
              disabled={disconnecting}
              className="text-blue-300 underline disabled:opacity-50"
            >
              {disconnecting ? "Disconnecting..." : "Disconnect"}
            </button>
          </div>
          {disconnectError && <p className="text-red-300 text-xs">{disconnectError}</p>}
        </div>
      )}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <ActionCard compact variant={variant} title="Create deck" description="Start a deck from scratch" icon={<AppIcon name="create" size={18}  />} iconClassName="bg-emerald-500/20 text-emerald-200" onClick={handleCreateDeck} />
        <ActionCard compact variant={variant} title="Import deck" description="Bring one in from Toolbox" icon={<AppIcon name="import" size={18} />} iconClassName="bg-orange-500/20 text-orange-200" onClick={handleImportDeck} />
        <ActionCard compact variant={variant} title="Browse decks" description="Explore community lists" icon={<AppIcon name="browse" size={18} />} iconClassName="bg-pink-500/20 text-pink-200" onClick={handleBrowseDecks} />
      </div>
      <CreateDeckModal
        open={createDeckModalOpen}
        closeModal={() => setCreateDeckModalOpen(false)}
      />
    </div>
  )
}
