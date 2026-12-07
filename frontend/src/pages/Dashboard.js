import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import axios from "axios";
import { Plus, Music, Trash2, Upload, Mic, Loader2, Search, HelpCircle, X, Keyboard, AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import BuildVersion from "../components/BuildVersion";
import {useBandFocus} from "../components/BandFocus";
import {sortSongs} from "../bandScope.mjs";
import {carriesFiles,pickDroppedAudio} from "../audioDrop.mjs";
import {matchingSongs} from "../songMatch.mjs";
import SongFromLink from "../components/SongFromLink";
import MergeDuplicates, { existingSongToast } from "../components/MergeDuplicates";
import { BackupReminder } from "../components/BackupStatus";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const API = `${BACKEND_URL}/api`;

export default function Dashboard() {
  const navigate = useNavigate();
  const focus=useBandFocus();
  const [sort,setSort]=useState({key:"name",dir:1});
  const sortBy=key=>setSort(old=>({key,dir:old.key===key?-old.dir:1}));
  const [songs, setSongs] = useState([]);
  const [showAudioSongModal, setShowAudioSongModal] = useState(false);
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);
  const [showLinkModal, setShowLinkModal] = useState(false);
  const [missingAudio, setMissingAudio] = useState(() => new Set());
  const [audioFile, setAudioFile] = useState(null);
  const [isCreatingFromAudio, setIsCreatingFromAudio] = useState(false);
  // null = default choice (the matching song that has lyrics, if any); '' = create a new song.
  const [audioTarget, setAudioTarget] = useState(null);
  const [dragDepth, setDragDepth] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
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

  useEffect(()=>{if(new URLSearchParams(window.location.search).get("newSetlist")==="1")navigate("/setlist/new",{replace:true});},[navigate]);

  const loadData = async () => {
    try {
      const [songsRes, statusRes] = await Promise.all([axios.get(`${API}/songs`), axios.get(`${API}/song-audio-status`).catch(() => ({ data: { missing: [] } }))]);
      setSongs(songsRes.data);
      setMissingAudio(new Set(statusRes.data.missing || []));
      setLoadFailed(false);
      setLoading(false);
    } catch (error) {
      console.error("Error loading data:", error);
      // An empty library after a failed load looks like the songs were deleted: say what happened and offer a retry.
      setLoadFailed(true);
      setLoading(false);
    }
  };

  const deleteSong = async (id, name) => {
    if (!window.confirm(`Delete "${name}"? You can restore it from Backup > Recently deleted for 30 days.`)) return;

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

    const target=audioMatches.find(s=>s.id===chosenTarget);
    let replace=false;
    if(target?.chord_chart?.trim()){
      if(!window.confirm(`"${target.name}" already has a chord chart. Replace it with chords from this recording?`))return;
      replace=true;
    }
    setIsCreatingFromAudio(true);

    const formData = new FormData();
    formData.append("file", audioFile);

    if(target){
      try{
        const {data}=await axios.post(`${API}/songs/${encodeURIComponent(target.id)}/chords-from-audio?apply=true&replace=${replace}`,formData,{headers:{"Content-Type":"multipart/form-data"}});
        setAudioFile(null);setAudioTarget(null);setShowAudioSongModal(false);
        const shown=data.performance_display==='chart'?' The teleprompter now shows chords and lyrics.':'';
        (data.placement==='timed'?toast.success:toast.warning)(`Chords added to "${target.name}". ${data.message}${shown} Verify by ear.`,{duration:9000});
        navigate(`/song/${target.id}`);
      }catch(error){
        toast.error(error.response?.data?.detail||"Could not add chords from this recording");
      }finally{
        setIsCreatingFromAudio(false);
      }
      return;
    }

    try {
      const response = await axios.post(`${API}/songs/from-audio?band=${encodeURIComponent(focus.name)}`, formData, {
        headers: { "Content-Type": "multipart/form-data" }
      });
      
      setSongs([...songs, response.data]);
      setAudioFile(null);
      setShowAudioSongModal(false);
      const created = response.data;
      if (!(created.lyrics || '').trim()) toast.warning(created.chord_chart ? "Song created with draft chords only: lyrics could not be transcribed, so chords are not over the words." : "Song created, but lyrics could not be transcribed.");
      else toast.success(created.chord_chart ? "Song created with lyrics and draft chords. Verify the chords by ear." : "Song created from audio! Opening editor...");
      
      // Navigate to edit the new song
      navigate(`/song/${response.data.id}`);
    } catch (error) {
      console.error("Error creating song from audio:", error);
      existingSongToast(error, navigate, "Failed to create song from audio");
    } finally {
      setIsCreatingFromAudio(false);
    }
  };

  const audioMatches = audioFile ? matchingSongs(audioFile.name, songs) : [];
  const chosenTarget = audioTarget ?? (audioMatches.find(s => s.lyrics?.trim())?.id || '');

  const createNewSong = () => {
    navigate("/song/new");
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

  // Drop a recording anywhere on the library to start a new song from it.
  const dragProps = {
    onDragEnter: (e) => { if (carriesFiles(e.dataTransfer)) { e.preventDefault(); setDragDepth(d => d + 1); } },
    onDragOver: (e) => { if (carriesFiles(e.dataTransfer)) { e.preventDefault(); e.dataTransfer.dropEffect = isCreatingFromAudio ? 'none' : 'copy'; } },
    onDragLeave: (e) => { if (carriesFiles(e.dataTransfer)) setDragDepth(d => Math.max(0, d - 1)); },
    onDrop: (e) => {
      if (!carriesFiles(e.dataTransfer)) return;
      e.preventDefault(); setDragDepth(0);
      if (isCreatingFromAudio) return;
      const {file, error} = pickDroppedAudio(e.dataTransfer.files);
      if (error) { toast.error(error); return; }
      setAudioFile(file); setAudioTarget(null); setShowAudioSongModal(true);
    },
  };

  return (
    <div className="min-h-screen p-4 md:p-8 lg:p-12 relative" {...dragProps}>
      {dragDepth > 0 && !isCreatingFromAudio && (
        <div className="fixed inset-0 z-40 pointer-events-none bg-black/70 border-4 border-dashed border-green-500 flex items-center justify-center" aria-hidden="true">
          <div className="text-center text-green-300 font-oswald uppercase tracking-wider">
            <Mic size={40} className="mx-auto mb-2" />
            <p className="text-2xl font-bold">Drop recording to create a song</p>
            <p className="text-sm text-zinc-300 normal-case tracking-normal">Lyrics are transcribed; chords, key and tempo are drafted for you to verify.</p>
          </div>
        </div>
      )}
      <div className="max-w-7xl mx-auto">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 print:hidden">
          <BuildVersion />
          <div className="flex items-center gap-2">
            <a className="text-sm text-amber-300 rounded border border-zinc-700 px-3 py-2" href="/repertoire">Repertoire</a>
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
                data-testid="covers-btn"
                onClick={() => navigate("/covers")}
                title="Covers still missing chords or lyrics"
                className="btn-secondary rounded-lg px-4 py-2.5 flex items-center gap-2 font-oswald uppercase tracking-wider text-sm transition-colors"
              >
                Covers
              </button>
              <button
                data-testid="import-song-btn"
                onClick={() => navigate("/music-import")}
                title="Import music (PDF, text, ChordPro and audio)"
                className="btn-secondary rounded-lg px-4 py-2.5 flex items-center gap-2 font-oswald uppercase tracking-wider text-sm transition-colors"
              >
                <Upload size={18} strokeWidth={1.5} />
                Import
              </button>
              <button
                data-testid="create-song-from-audio-btn"
                onClick={() => setShowAudioSongModal(true)}
                className="btn-secondary rounded-lg px-4 py-2.5 flex items-center gap-2 font-oswald uppercase tracking-wider text-sm"
              >
                <Mic size={18} strokeWidth={2} />
                From Recording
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

          <MergeDuplicates onMerged={loadData} />
          <BackupReminder />

          {filteredSongs.length === 0 ? (
            <div className="bg-zinc-900/50 border border-zinc-800 rounded-xl p-12 text-center">
              <Music size={48} className="mx-auto mb-4 text-zinc-700" strokeWidth={1.5} />
              <p className="text-zinc-500">
                {loadFailed ? <span data-testid="library-load-failed">Could not load the library (your songs are safe). <button className="underline text-amber-300" onClick={()=>{setLoading(true);loadData();}}>Try again</button></span> : searchQuery ? `No songs matching "${searchQuery}"` : (focus.id?"No songs in this band focus. Assign songs in Repertoire or select All bands.":"No songs yet. Create or import one!")}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-zinc-800">
              <table className="w-full text-left text-sm whitespace-nowrap" aria-label="Song library">
                <thead className="bg-zinc-900 text-zinc-400"><tr>{[['name','Title'],['artist','Artist'],['key','Key'],['tempo','BPM'],['duration','Length'],['audio','Audio']].map(([key,label])=><th key={key} scope="col" className="px-3 py-2" aria-sort={sort.key===key?(sort.dir===1?'ascending':'descending'):'none'}><button className="hover:text-amber-300" onClick={()=>sortBy(key)}>{label}{sort.key===key?(sort.dir===1?' ↑':' ↓'):''}</button></th>)}<th scope="col" className="px-3 py-2 text-right">Actions</th></tr></thead>
                <tbody className="divide-y divide-zinc-800">{filteredSongs.map(song=><tr key={song.id} data-testid={`song-card-${song.id}`} className="hover:bg-zinc-900/60">
                  <td className="px-3 py-2 min-w-[11rem] whitespace-normal"><a href={`/song/${encodeURIComponent(song.id)}`} className="font-semibold text-white hover:text-amber-300">{song.name}</a></td>
                  <td className="px-3 py-2 whitespace-normal text-zinc-400">{song.artist||'—'}</td><td className="px-3 py-2 font-mono">{song.key||'—'}</td><td className="px-3 py-2 font-mono">{song.tempo||'—'}</td><td className="px-3 py-2 font-mono">{song.duration||'—'}</td><td className="px-3 py-2">{song.audio_file&&!missingAudio.has(song.id)?<span title="Practice recording" className="text-emerald-400">♪</span>:/^https:\/\/www\.youtube\.com\/watch\?v=/.test(song.source_url||'')?<span title="Practice Mode plays the YouTube link" className="text-emerald-400 text-xs">YouTube</span>:song.audio_file?<span title="The recording file is missing. Open the song's Audio tab." className="text-red-400 text-xs">missing</span>:'—'}</td>
                  <td className="px-3 py-2"><div className="flex justify-end gap-1"><button data-testid={`delete-song-${song.id}`} onClick={()=>deleteSong(song.id,song.name)} aria-label={`Delete ${song.name}`} title="Delete" className="p-2 text-zinc-400 hover:text-red-400"><Trash2 size={17}/></button></div></td>
                </tr>)}</tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {showLinkModal && (
        <SongFromLink bandId={focus.id} bandName={focus.name} onClose={() => setShowLinkModal(false)}
          onDone={({song, created}) => {setSongs(old => old.some(s => s.id === song.id) ? old.map(s => s.id === song.id ? song : s) : [...old, song]);setShowLinkModal(false);if (created) navigate(`/song/${song.id}`);}} />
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
              Choose or drop a recording to create a new song. Lyrics are transcribed and duration extracted. Guitar chords, key and tempo are detected as a draft chord chart — verify them by ear.
            </p>
            <button type="button" data-testid="audio-modal-use-link" className="text-sm text-amber-300 underline mb-4" disabled={isCreatingFromAudio}
              onClick={() => { setShowAudioSongModal(false); setAudioFile(null); setShowLinkModal(true); }}>
              Have a Bandcamp or YouTube link instead?
            </button>
            <div className="bg-green-900/30 border border-green-600 p-3 rounded-none mb-4">
              <p className="text-green-400 text-xs">
                ✓ Supports MP3, WAV, M4A, OGG, FLAC (max 50MB)
              </p>
            </div>
            <input
              data-testid="audio-song-file-input"
              type="file"
              accept=".mp3,.wav,.m4a,.mp4,.ogg,.flac,.aac,audio/*"
              onChange={(e) => {setAudioFile(e.target.files[0]);setAudioTarget(null);}}
              disabled={isCreatingFromAudio}
              className="w-full bg-zinc-950 border border-zinc-800 rounded-none px-4 py-3 text-white file:mr-4 file:py-2 file:px-4 file:rounded-none file:border-0 file:bg-green-600 file:text-white file:font-oswald file:uppercase file:font-bold file:cursor-pointer hover:file:bg-green-700 disabled:opacity-50 mb-6"
            />
            {audioFile && (
              <div className="bg-zinc-950 border border-zinc-800 p-3 mb-4 text-sm">
                <div className="text-zinc-400">Selected file:</div>
                <div className="text-white font-mono text-xs truncate">{audioFile.name}</div>
              </div>
            )}
            {audioMatches.length > 0 && (
              <fieldset className="border border-amber-600 bg-amber-950/30 p-3 mb-4 text-sm space-y-2" disabled={isCreatingFromAudio}>
                <legend className="px-1 text-amber-300">This looks like a song you already have</legend>
                {audioMatches.map(s => (
                  <label key={s.id} className="flex gap-2 items-start">
                    <input type="radio" name="audio-target" checked={chosenTarget === s.id} onChange={() => setAudioTarget(s.id)} />
                    <span>Add chords over the lyrics of <b>{s.name}</b>
                      <span className="block text-xs text-zinc-400">{s.lyrics?.trim() ? 'Has lyrics' : 'No lyrics yet'}{s.chord_chart?.trim() ? ' · already has a chord chart (you will be asked before replacing)' : ''}</span>
                    </span>
                  </label>
                ))}
                <label className="flex gap-2 items-start">
                  <input type="radio" name="audio-target" checked={chosenTarget === ''} onChange={() => setAudioTarget('')} />
                  <span>Create a separate new song</span>
                </label>
              </fieldset>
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
                    {chosenTarget ? 'Detecting chords...' : 'Creating...'}
                  </>
                ) : (
                  chosenTarget ? 'Add Chords' : 'Create Song'
                )}
              </button>
              <button
                data-testid="audio-song-cancel"
                onClick={() => {
                  setShowAudioSongModal(false);
                  setAudioFile(null);
                  setAudioTarget(null);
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
