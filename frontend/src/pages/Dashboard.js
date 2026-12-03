import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import axios from "axios";
import { Plus, Music, Trash2, Upload, Mic, Loader2, Search, Copy, HelpCircle, X, Keyboard, AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import BuildVersion from "../components/BuildVersion";
import {useBandFocus} from "../components/BandFocus";
import {sortSongs} from "../bandScope.mjs";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const API = `${BACKEND_URL}/api`;

export default function Dashboard() {
  const navigate = useNavigate();
  const focus=useBandFocus();
  const [sort,setSort]=useState({key:"name",dir:1});
  const sortBy=key=>setSort(old=>({key,dir:old.key===key?-old.dir:1}));
  const [songs, setSongs] = useState([]);
  const [showNewSetListModal, setShowNewSetListModal] = useState(()=>new URLSearchParams(window.location.search).get("newSetlist")==="1");
  const [showAudioSongModal, setShowAudioSongModal] = useState(false);
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);
  const [audioFile, setAudioFile] = useState(null);
  const [isCreatingFromAudio, setIsCreatingFromAudio] = useState(false);
  const [newSetListName, setNewSetListName] = useState("");
  const [selectedSongIds, setSelectedSongIds] = useState([]);
  const [creatingSetlist,setCreatingSetlist]=useState(false);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");

  // Keyboard shortcut listener
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === '?' && !e.target.matches('input, textarea')) {
        e.preventDefault();
        setShowShortcutsModal(true);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Filter songs by search query
  const scopedSongs=songs.filter(focus.song);
  const filteredSongs = sortSongs(scopedSongs.filter(song => {
    if (!searchQuery.trim()) return true;
    const query = searchQuery.toLowerCase();
    return (
      song.name?.toLowerCase().includes(query) ||
      song.artist?.toLowerCase().includes(query) ||
      [song.key,song.lyrics,song.notes,...(song.tags||[]),...(song.bands||[])].some(v => String(v||'').toLowerCase().includes(query))
    );
  }),sort.key,sort.dir);

  useEffect(() => {
    loadData();
  }, []);
  useEffect(()=>{if(!loading&&window.location.hash==='#songs')document.getElementById('songs')?.scrollIntoView();},[loading]);

  useEffect(()=>{if(new URLSearchParams(window.location.search).get("newSetlist")==="1"){setShowNewSetListModal(true);navigate("/songs",{replace:true});}},[navigate]);

  const loadData = async () => {
    try {
      const songsRes = await axios.get(`${API}/songs`);
      setSongs(songsRes.data);
      setLoading(false);
    } catch (error) {
      console.error("Error loading data:", error);
      toast.error("Failed to load data");
      setLoading(false);
    }
  };

  const createSetList = async () => {
    if(creatingSetlist)return;
    if (!newSetListName.trim()) {
      toast.error("Please enter a set list name");
      return;
    }

    setCreatingSetlist(true);
    try {
      const response = await axios.post(`${API}/setlists`, {
        name: newSetListName.trim(),
        band: focus.name,
        song_ids: selectedSongIds.filter(id=>scopedSongs.some(s=>s.id===id))
      });
      try{localStorage.setItem('stagehand.last-setlist',response.data.id);}catch{}
      setNewSetListName("");
      setSelectedSongIds([]);
      setShowNewSetListModal(false);
      toast.success(`Set list created with ${selectedSongIds.length} songs!`);
      navigate(`/setlist/${response.data.id}`);
    } catch (error) {
      console.error("Error creating set list:", error);
      toast.error("Failed to create set list");
    } finally {setCreatingSetlist(false);}
  };

  const toggleSongSelection = (songId) => {
    setSelectedSongIds(prev => 
      prev.includes(songId) 
        ? prev.filter(id => id !== songId)
        : [...prev, songId]
    );
  };

  const selectAllSongs = () => {
    setSelectedSongIds(scopedSongs.map(s => s.id));
  };

  const deselectAllSongs = () => {
    setSelectedSongIds([]);
  };

  const deleteSong = async (id, name) => {
    if (!window.confirm(`Delete "${name}"?`)) return;

    try {
      await axios.delete(`${API}/songs/${id}`);
      setSongs(songs.filter(s => s.id !== id));
      toast.success(`"${name}" deleted`);
    } catch (error) {
      console.error("Error deleting song:", error);
      toast.error("Failed to delete song");
    }
  };



  const handleCreateFromAudio = async () => {
    if (!audioFile) {
      toast.error("Please select an audio file");
      return;
    }

    setIsCreatingFromAudio(true);

    const formData = new FormData();
    formData.append("file", audioFile);

    try {
      const response = await axios.post(`${API}/songs/from-audio?band=${encodeURIComponent(focus.name)}`, formData, {
        headers: { "Content-Type": "multipart/form-data" }
      });
      
      setSongs([...songs, response.data]);
      setAudioFile(null);
      setShowAudioSongModal(false);
      toast.success("Song created from audio! Opening editor...");
      
      // Navigate to edit the new song
      navigate(`/song/${response.data.id}`);
    } catch (error) {
      console.error("Error creating song from audio:", error);
      toast.error(error.response?.data?.detail || "Failed to create song from audio");
    } finally {
      setIsCreatingFromAudio(false);
    }
  };

  const createNewSong = () => {
    navigate("/song/new");
  };

  const duplicateSong = async (song) => {
    try {
      const newSong = {
        name: `${song.name} (Copy)`,
        bands: [...new Set([...(song.bands||[]),...(focus.name?[focus.name]:[])])],
        artist: song.artist || "",
        key: song.key || "",
        tempo: song.tempo || "",
        duration: song.duration || "",
        notes: song.notes || "",
        lyrics: song.lyrics || "",
        chord_chart: song.chord_chart || "",
        tab_text: song.tab_text || "",
        tab_source_url: song.tab_source_url || "",
        chart_key: song.chart_key || "",
        scroll_speed: song.scroll_speed || 1.0,
        auto_scroll: song.auto_scroll ?? true
      };
      const response = await axios.post(`${API}/songs`, newSong);
      setSongs([...songs, response.data]);
      toast.success(`Duplicated "${song.name}"`);
    } catch (error) {
      console.error("Error duplicating song:", error);
      toast.error("Failed to duplicate song");
    }
  };

  const clearAllData = async () => {
    const firstConfirm = window.confirm(
      "⚠️ WARNING: This will DELETE ALL songs and setlists!\n\nThis action cannot be undone.\n\nAre you sure?"
    );
    if (!firstConfirm) return;

    const typed = window.prompt("Type DELETE to confirm:");
    if (typed !== "DELETE") {
      toast.error("Cancelled - you must type DELETE exactly");
      return;
    }

    try {
      const response = await axios.delete(`${API}/clear-all`);
      setSongs([]);
      try{localStorage.removeItem("stagehand.last-setlist");}catch{}
      toast.success(`Cleared ${response.data.songs_deleted} songs and ${response.data.setlists_deleted} setlists`);
    } catch (error) {
      console.error("Error clearing data:", error);
      toast.error("Failed to clear all data");
      await loadData();
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-zinc-400 font-mono">LOADING...</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen p-4 md:p-8 lg:p-12">
      <div className="max-w-7xl mx-auto">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 print:hidden">
          <BuildVersion />
          <div className="flex items-center gap-2">
            <a className="text-sm text-amber-300 rounded border border-zinc-700 px-3 py-2" href="/repertoire">Repertoire &amp; setlist planner</a>
            <button data-testid="shortcuts-btn" onClick={()=>setShowShortcutsModal(true)} title="Keyboard shortcuts (?)" className="text-zinc-400 hover:text-amber-400 p-2"><HelpCircle size={20}/></button>
            <button disabled={!!focus.id} data-testid="clear-all-data-btn" onClick={clearAllData} title="Clear all data" className="text-zinc-500 hover:text-red-500 p-2"><Trash2 size={20}/></button>
          </div>
        </div>

        {/* Songs Library Section */}
        <div id="songs">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
            <h2 className="text-2xl md:text-3xl font-oswald font-semibold tracking-tight text-white">
              Song library
            </h2>
            
            {/* Search Bar */}
            <div className="relative flex-1 max-w-md">
              <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
              <input
                data-testid="song-search-input"
                type="text"
                placeholder="Search songs by title or artist..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full bg-zinc-900/50 border border-zinc-800 rounded-lg pl-10 pr-4 py-2.5 text-white placeholder:text-zinc-600 focus:ring-1 focus:ring-amber-500 focus:border-amber-500 outline-none transition-all"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery("")}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-white"
                >
                  <X size={16} />
                </button>
              )}
            </div>
            
            <div className="flex gap-3">
              <button
                data-testid="import-song-btn"
                onClick={() => navigate("/music-import")}
                title="Import music (PDF, text, ChordPro and audio)"
                className="btn-secondary rounded-lg p-2.5 transition-colors"
              >
                <Upload size={18} strokeWidth={1.5} />
              </button>
              <button
                data-testid="create-song-from-audio-btn"
                onClick={() => setShowAudioSongModal(true)}
                className="btn-secondary rounded-lg px-4 py-2.5 flex items-center gap-2 font-oswald uppercase tracking-wider text-sm"
              >
                <Mic size={18} strokeWidth={2} />
                From Audio
              </button>
              <button
                data-testid="create-song-btn"
                onClick={createNewSong}
                className="btn-primary rounded-lg px-5 py-2.5 flex items-center gap-2 font-oswald uppercase tracking-wider text-sm"
              >
                <Plus size={18} strokeWidth={2.5} />
                New Song
              </button>
            </div>
          </div>

          {filteredSongs.length === 0 ? (
            <div className="bg-zinc-900/50 border border-zinc-800 rounded-xl p-12 text-center">
              <Music size={48} className="mx-auto mb-4 text-zinc-700" strokeWidth={1.5} />
              <p className="text-zinc-500">
                {searchQuery ? `No songs matching "${searchQuery}"` : (focus.id?"No songs in this band focus. Assign songs in Repertoire or select All bands.":"No songs yet. Create or import one!")}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-zinc-800">
              <table className="w-full text-left text-sm whitespace-nowrap" aria-label="Song library">
                <thead className="bg-zinc-900 text-zinc-400"><tr>{[['name','Title'],['artist','Artist'],['key','Key'],['tempo','BPM'],['duration','Length'],['audio','Audio']].map(([key,label])=><th key={key} scope="col" className="px-3 py-2" aria-sort={sort.key===key?(sort.dir===1?'ascending':'descending'):'none'}><button className="hover:text-amber-300" onClick={()=>sortBy(key)}>{label}{sort.key===key?(sort.dir===1?' ↑':' ↓'):''}</button></th>)}<th scope="col" className="px-3 py-2 text-right">Actions</th></tr></thead>
                <tbody className="divide-y divide-zinc-800">{filteredSongs.map(song=><tr key={song.id} data-testid={`song-card-${song.id}`} className="hover:bg-zinc-900/60">
                  <td className="px-3 py-2 min-w-[11rem] whitespace-normal"><a href={`/song/${encodeURIComponent(song.id)}`} className="font-semibold text-white hover:text-amber-300">{song.name}</a></td>
                  <td className="px-3 py-2 whitespace-normal text-zinc-400">{song.artist||'—'}</td><td className="px-3 py-2 font-mono">{song.key||'—'}</td><td className="px-3 py-2 font-mono">{song.tempo||'—'}</td><td className="px-3 py-2 font-mono">{song.duration||'—'}</td><td className="px-3 py-2">{song.audio_file?<span title="Has practice recording" className="text-emerald-400">♪</span>:'—'}</td>
                  <td className="px-3 py-2"><div className="flex justify-end gap-1"><button data-testid={`duplicate-song-${song.id}`} onClick={()=>duplicateSong(song)} aria-label={`Duplicate ${song.name}`} title="Duplicate" className="p-2 text-zinc-400 hover:text-amber-300"><Copy size={17}/></button><button data-testid={`delete-song-${song.id}`} onClick={()=>deleteSong(song.id,song.name)} aria-label={`Delete ${song.name}`} title="Delete" className="p-2 text-zinc-400 hover:text-red-400"><Trash2 size={17}/></button></div></td>
                </tr>)}</tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* New Set List Modal */}
      {showNewSetListModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-6 max-w-lg w-full max-h-[80vh] flex flex-col">
            <h3 className="text-2xl font-oswald font-bold uppercase mb-4 text-amber-400">
              Create Set List
            </h3>
            {focus.name&&<p className="text-sm text-amber-300 mb-2">Band: {focus.name}</p>}
            <input
              data-testid="setlist-name-input"
              type="text"
              placeholder="Set List Name"
              value={newSetListName}
              onChange={(e) => setNewSetListName(e.target.value)}
              onKeyPress={(e) => e.key === 'Enter' && createSetList()}
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-4 py-3 text-white placeholder:text-zinc-600 focus:ring-2 focus:ring-amber-500/50 focus:border-amber-500 outline-none mb-4"
              autoFocus
            />
            
            {/* Song Selection */}
            <div className="mb-4">
              <div className="flex items-center justify-between mb-2">
                <span className="text-sm text-zinc-400">
                  Select songs ({selectedSongIds.length} selected)
                </span>
                <div className="flex gap-2">
                  <button
                    onClick={selectAllSongs}
                    className="text-xs text-amber-400 hover:text-amber-300"
                  >
                    Select All
                  </button>
                  <span className="text-zinc-600">|</span>
                  <button
                    onClick={deselectAllSongs}
                    className="text-xs text-zinc-400 hover:text-white"
                  >
                    Clear
                  </button>
                </div>
              </div>
              
              <div className="border border-zinc-800 rounded-lg max-h-60 overflow-y-auto bg-zinc-950/50">
                {scopedSongs.length === 0 ? (
                  <p className="text-zinc-500 text-sm p-4 text-center">No songs yet</p>
                ) : (
                  scopedSongs.map((song) => (
                    <label
                      key={song.id}
                      className="flex items-center gap-3 px-4 py-3 hover:bg-zinc-800/50 cursor-pointer border-b border-zinc-800/50 last:border-0"
                    >
                      <input
                        type="checkbox"
                        checked={selectedSongIds.includes(song.id)}
                        onChange={() => toggleSongSelection(song.id)}
                        className="w-4 h-4 rounded border-zinc-600 bg-zinc-800 text-amber-500 focus:ring-amber-500 focus:ring-offset-0"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="text-white text-sm truncate">{song.name}</div>
                        {song.artist && (
                          <div className="text-zinc-500 text-xs truncate">{song.artist}</div>
                        )}
                      </div>
                      {song.duration && (
                        <span className="text-zinc-600 text-xs font-mono">{song.duration}</span>
                      )}
                    </label>
                  ))
                )}
              </div>
            </div>
            
            <div className="flex gap-3 mt-auto">
              <button
                data-testid="create-setlist-confirm"
                onClick={createSetList}
                disabled={creatingSetlist}
                className="flex-1 btn-primary rounded-lg py-3 font-oswald uppercase tracking-wider"
              >
                Create {selectedSongIds.length > 0 && `(${selectedSongIds.length} songs)`}
              </button>
              <button
                data-testid="create-setlist-cancel"
                disabled={creatingSetlist}
                onClick={() => {
                  setShowNewSetListModal(false);
                  setNewSetListName("");
                  setSelectedSongIds([]);
                }}
                className="flex-1 btn-secondary rounded-lg py-3 font-oswald uppercase tracking-wider"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* New Song from Audio Modal */}
      {showAudioSongModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-zinc-900 border-2 border-green-500 rounded-none p-8 max-w-md w-full">
            <h3 className="text-2xl font-oswald font-bold uppercase mb-6 text-green-400 flex items-center gap-2">
              <Mic size={24} strokeWidth={2} />
              New Song from Audio
            </h3>
            <p className="text-zinc-400 text-sm mb-4">
              Upload an audio file to create a new song. Lyrics will be automatically transcribed and duration extracted.
            </p>
            <div className="bg-green-900/30 border border-green-600 p-3 rounded-none mb-4">
              <p className="text-green-400 text-xs">
                ✓ Supports MP3, WAV, M4A, OGG, FLAC (max 50MB)
              </p>
            </div>
            <input
              data-testid="audio-song-file-input"
              type="file"
              accept=".mp3,.wav,.m4a,.mp4,.ogg,.flac,.aac,audio/*"
              onChange={(e) => setAudioFile(e.target.files[0])}
              disabled={isCreatingFromAudio}
              className="w-full bg-zinc-950 border border-zinc-800 rounded-none px-4 py-3 text-white file:mr-4 file:py-2 file:px-4 file:rounded-none file:border-0 file:bg-green-600 file:text-white file:font-oswald file:uppercase file:font-bold file:cursor-pointer hover:file:bg-green-700 disabled:opacity-50 mb-6"
            />
            {audioFile && (
              <div className="bg-zinc-950 border border-zinc-800 p-3 mb-4 text-sm">
                <div className="text-zinc-400">Selected file:</div>
                <div className="text-white font-mono text-xs truncate">{audioFile.name}</div>
              </div>
            )}
            <div className="flex gap-4">
              <button
                data-testid="audio-song-confirm"
                onClick={handleCreateFromAudio}
                disabled={isCreatingFromAudio || !audioFile}
                className="flex-1 rounded-none font-oswald uppercase tracking-wider font-bold bg-green-600 text-white hover:bg-green-700 transition-all active:scale-95 border-2 border-transparent px-6 py-3 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                {isCreatingFromAudio ? (
                  <>
                    <Loader2 size={18} className="animate-spin" />
                    Creating...
                  </>
                ) : (
                  'Create Song'
                )}
              </button>
              <button
                data-testid="audio-song-cancel"
                onClick={() => {
                  setShowAudioSongModal(false);
                  setAudioFile(null);
                }}
                disabled={isCreatingFromAudio}
                className="flex-1 rounded-none font-oswald uppercase tracking-wider font-bold bg-zinc-800 text-white hover:bg-zinc-700 border-2 border-zinc-700 px-6 py-3 disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Keyboard Shortcuts Modal */}
      {showShortcutsModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-8 max-w-lg w-full">
            <div className="flex items-center justify-between mb-6">
              <h3 className="text-2xl font-oswald font-bold text-white flex items-center gap-3">
                <Keyboard size={24} className="text-amber-400" />
                Keyboard Shortcuts
              </h3>
              <button
                data-testid="close-shortcuts-modal"
                onClick={() => setShowShortcutsModal(false)}
                className="text-zinc-500 hover:text-white transition-colors"
              >
                <X size={24} />
              </button>
            </div>

            <div className="space-y-6">
              {/* Teleprompter Shortcuts */}
              <div>
                <h4 className="text-sm font-oswald uppercase tracking-wider text-amber-400 mb-3">
                  Teleprompter
                </h4>
                <div className="space-y-2">
                  {[
                    { key: "Space", action: "Play / Pause" },
                    { key: "→ or PageDown", action: "Next Song (legacy profile)" },
                    { key: "← or PageUp", action: "Previous Song (legacy profile)" },
                    { key: "Home", action: "Start Set" },
                    { key: "Escape", action: "Stop" },
                    { key: "S", action: "Toggle Settings" },
                  ].map((shortcut) => (
                    <div key={shortcut.key} className="flex items-center justify-between">
                      <span className="text-zinc-400 text-sm">{shortcut.action}</span>
                      <kbd className="bg-zinc-800 border border-zinc-700 text-zinc-300 px-2 py-1 rounded text-xs font-mono">
                        {shortcut.key}
                      </kbd>
                    </div>
                  ))}
                </div>
              </div>

              {/* Dashboard Shortcuts */}
              <div>
                <h4 className="text-sm font-oswald uppercase tracking-wider text-violet-400 mb-3">
                  Dashboard
                </h4>
                <div className="space-y-2">
                  {[
                    { key: "?", action: "Show this help" },
                  ].map((shortcut) => (
                    <div key={shortcut.key} className="flex items-center justify-between">
                      <span className="text-zinc-400 text-sm">{shortcut.action}</span>
                      <kbd className="bg-zinc-800 border border-zinc-700 text-zinc-300 px-2 py-1 rounded text-xs font-mono">
                        {shortcut.key}
                      </kbd>
                    </div>
                  ))}
                </div>
              </div>

              {/* Touch Gestures */}
              <div>
                <h4 className="text-sm font-oswald uppercase tracking-wider text-emerald-400 mb-3">
                  Touch Gestures (Teleprompter)
                </h4>
                <div className="space-y-2 text-sm text-zinc-400">
                  <div className="flex items-center justify-between">
                    <span>Swipe Left</span>
                    <span className="text-zinc-500">Next Song</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Swipe Right</span>
                    <span className="text-zinc-500">Previous Song</span>
                  </div>
                </div>
              </div>

              {/* Foot Pedal */}
              <div className="pt-4 border-t border-zinc-800">
                <h4 className="text-sm font-oswald uppercase tracking-wider text-zinc-500 mb-2">
                  Bluetooth Foot Pedal
                </h4>
                <p className="text-xs text-zinc-600">
                  Pair your Bluetooth page turner in system settings. In the teleprompter, select the iRig BlueTurn profile or configure and test your own pedal mappings. Settings also work offline.
                </p>
              </div>
            </div>

            <button
              onClick={() => setShowShortcutsModal(false)}
              className="w-full mt-6 btn-primary rounded-lg py-3 font-oswald uppercase tracking-wider"
            >
              Got it
            </button>
          </div>
        </div>
      )}

    </div>
  );
}
