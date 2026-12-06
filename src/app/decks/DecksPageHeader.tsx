import { useEffect, useState } from "react";
import axios from "axios";
import { Card, CardDescription, CardHeader, CardTitle } from "@/client/ui/card";
import CreateDeckModal from "../components/Modals/CreateDeckModal";
import { useAppDispatch, useAppSelector } from "@/client/redux/hooks";
import { openImportDeckModal } from "@/client/redux/modalsSlice";
import { LtbConnectionStatus } from "@/shared/interfaces/LtbUser";

export default function DecksPageHeader() {
  const dispatch = useAppDispatch();
  const importDeckModalOpen = useAppSelector((state) => state.modalsState.importDeckModalOpen);
  const [createDeckModalOpen, setCreateDeckModalOpen] = useState(false);
  const [ltbStatus, setLtbStatus] = useState<LtbConnectionStatus>("none");
  const [ltbLogin, setLtbLogin] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const [disconnectError, setDisconnectError] = useState("");

  useEffect(() => {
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

  return (
    <div className="mb-6">
      {/* Header */}
      <div className="text-center mb-6">
        <h1 className="text-3xl sm:text-4xl md:text-5xl font-bold text-white mb-2">
          Decks
        </h1>
        <p className="text-sm sm:text-base text-gray-300 max-w-2xl mx-auto">
          Create and Edit your decks
        </p>
        {ltbStatus === "connected" && ltbLogin && (
          <div className="mt-3 flex flex-col items-center gap-1">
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
      </div>

      {/* Action Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-4xl mx-auto w-full">
        <Card className="bg-white/10 border-white/20 text-white hover:bg-white/20 transition-colors cursor-pointer" onClick={handleCreateDeck}>
          <CardHeader className="p-2 sm:p-4">
            <CardTitle className="flex items-center gap-2 text-base sm:text-lg">
              <div className="w-5 h-5 sm:w-6 sm:h-6 bg-blue-500 rounded-lg flex items-center justify-center">
                <svg className="w-3 h-3 sm:w-4 sm:h-4 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
                </svg>
              </div>
              Create Deck
            </CardTitle>
            <CardDescription className="text-gray-300 text-xs sm:text-sm">
              Build a new deck from scratch
            </CardDescription>
          </CardHeader>
        </Card>

        <Card className="bg-white/10 border-white/20 text-white hover:bg-white/20 transition-colors cursor-pointer" onClick={handleImportDeck}>
          <CardHeader className="p-2 sm:p-4">
            <CardTitle className="flex items-center gap-2 text-base sm:text-lg">
              <div className="w-5 h-5 sm:w-6 sm:h-6 bg-purple-500 rounded-lg flex items-center justify-center">
                <svg className="w-3 h-3 sm:w-4 sm:h-4 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                </svg>
              </div>
              Import Deck
            </CardTitle>
            <CardDescription className="text-gray-300 text-xs sm:text-sm">
              Import deck from Toolbox
            </CardDescription>
          </CardHeader>
        </Card>
      </div>

      {/* Create Deck Modal */}
      <CreateDeckModal
        open={createDeckModalOpen}
        closeModal={() => setCreateDeckModalOpen(false)}
      />
    </div>
  )
}