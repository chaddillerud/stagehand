import "@/App.css";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import WorkspaceNav from "./components/WorkspaceNav";
import {BandFocusProvider,BandGate} from "./components/BandFocus";
import Dashboard from "./pages/Dashboard";
import Home from "./pages/Home";
import SetListEditor from "./pages/SetListEditor";
import Setlists from "./pages/Setlists";
import SongEditor from "./pages/SongEditor";
import Teleprompter from "./pages/Teleprompter";
import PrintSetlist from "./pages/PrintSetlist";
import OfflinePlayer from "./pages/OfflinePlayer";
import Repertoire from "./pages/Repertoire";
import Gigs from "./pages/Gigs";
import GigPreparation from "./pages/GigPreparation";
import Rehearsals from "./pages/Rehearsals";
import Charts from "./pages/Charts";
import Tabs from "./pages/Tabs";
import MusicImport from "./pages/MusicImport";
import Covers from "./pages/Covers";
import ChordImport from "./pages/ChordImport";
import Backups from "./pages/Backups";
import Settings from "./pages/Settings";
import { Toaster } from "sonner";

function App() {
  return (
    <div className="App">
      <Toaster position="top-right" />
      <BrowserRouter>
        <BandFocusProvider>
        <WorkspaceNav />
        <BandGate><Routes>
          <Route path="/" element={<Home />} />
          <Route path="/songs" element={<Dashboard />} />
          <Route path="/repertoire" element={<Repertoire />} />
          <Route path="/gigs" element={<Gigs />} />
          <Route path="/gigs/prepare" element={<GigPreparation />} />
          <Route path="/rehearsals" element={<Rehearsals />} />
          <Route path="/charts" element={<Charts />} />
          <Route path="/charts/:songId" element={<Charts />} />
          <Route path="/tabs" element={<Tabs />} />
          <Route path="/music-import" element={<MusicImport />} />
            <Route path="/covers" element={<Covers />} />
            <Route path="/chord-import" element={<ChordImport />} />
          <Route path="/tabs/:songId" element={<Tabs />} />
          <Route path="/backup" element={<Backups />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/offline" element={<OfflinePlayer />} />
          <Route path="/offline/:id" element={<OfflinePlayer />} />
          <Route path="/setlists" element={<Setlists />} />
          <Route path="/setlist/:id" element={<SetListEditor />} />
          <Route path="/setlist/:id/print" element={<PrintSetlist />} />
          <Route path="/song/:id" element={<SongEditor />} />
          <Route path="/prompter/:setlistId" element={<Teleprompter />} />
        </Routes></BandGate>
        </BandFocusProvider>
      </BrowserRouter>
    </div>
  );
}

export default App;
