"use client";
import { Suspense } from 'react'
import CreateRoomModal from "./components/Modals/CreateRoomModal";
import JoinRoomModal from "./components/Modals/JoinRoomModal";
import DevToolboxConnect from "./components/DevToolboxConnect";
import Home from "./Home";
import NewHome from "./NewHome";
import { useUiVariant } from "./components/arena/uiVariant";
import HelpModal from "./components/Modals/HelpModal";
import PreviewDeckModal from "./components/Modals/PreviewDeckModal";
import axios from "@/client/utils/http";
import { useRouter } from 'next/navigation';
import { HTML5Backend } from 'react-dnd-html5-backend';
import { DndProvider } from 'react-dnd';

function Page() {
  const router = useRouter();
  const variant = useUiVariant();
  
  return (
    <div>
      <DndProvider backend={HTML5Backend}>
        <main className={"relative flex flex-col justify-center items-center h-screen w-screen"}>
          {variant === "arena" ? <div className="h-full w-full"><NewHome /></div> : <Home />}
          {process.env.NODE_ENV === "development" && variant !== "arena" && <div className='dev-tools fixed flex flex-col left-0 top-1/3 z-40 gap-2 max-w-xs bg-white p-2'>
            <button
              className="cursor-pointer text-black"
              onClick={async () => {
                //create test game quickly
                try {
                  const res = await axios.post(`${window.location.origin}/createRoom`, {
                    roomName: 'Restingtoom123',
                    playerName: 'Test Player',
                    sandboxMode: true,
                    // deckId: "68d414053a94febdaeab0678",
                    deckId: "69af5fd24f5aaff5d62fd836",
                    roomPassword: ""
                  });
                  const { roomName: newRoomName } = res.data;
                  // router.push(`/play?room=${newRoomName}&playerName=Testingroom123&deckId=68d414053a94febdaeab0678`);
                  router.push(`/play?room=${newRoomName}&playerName=Testingroom123&deckId=69af5fd24f5aaff5d62fd836`);
                } catch {
                  alert(" U R FAIL");
                }
              }}
            >
              Create Test Game
            </button>
            <DevToolboxConnect />
          </div>}
          <CreateRoomModal />
          <JoinRoomModal />
          <HelpModal />
          <PreviewDeckModal />

        </main>
      </DndProvider>
    </div>
  );
}

export default function BasePage() {
  return (<Suspense>
    <Page />
  </Suspense>)
}
