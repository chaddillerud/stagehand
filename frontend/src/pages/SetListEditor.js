import { useState, useEffect } from "react";
import {useBandFocus} from "../components/BandFocus";
import {rememberWork} from "../home.mjs";
import { useParams, useNavigate } from "react-router-dom";
import axios from "axios";
import { ArrowLeft, Save, Trash2, Play, Plus, GripVertical, X, Printer, Music } from "lucide-react";
import { toast } from "sonner";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const API = `${BACKEND_URL}/api`;

export default function SetListEditor() {
  const focus=useBandFocus();
  const { id } = useParams();
  const navigate = useNavigate();
  const [setlist, setSetlist] = useState(null);
  const [songs, setSongs] = useState([]);
  const [allSongs, setAllSongs] = useState([]);
  const [name, setName] = useState("");
  const [bandName,setBandName]=useState("");
  const [showAddSongModal, setShowAddSongModal] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy,setBusy]=useState(false);
  const dirty=!!setlist&&(name!==setlist.name||bandName!==(setlist.band||"")||JSON.stringify(songs.map(s=>s.id))!==JSON.stringify(setlist.song_ids||[]));
  useEffect(()=>{if(!dirty)return;const guard=e=>{e.preventDefault();e.returnValue='';};window.addEventListener('beforeunload',guard);return()=>window.removeEventListener('beforeunload',guard);},[dirty]);

  useEffect(() => {
    setLoading(true);setSetlist(null);
    const controller = new AbortController();
  const loadData = async () => {
    const signal = controller.signal;
    try {
      const [setlistRes, allSongsRes] = await Promise.all([
        axios.get(`${API}/setlists/${id}`, { signal }),
        axios.get(`${API}/songs`, { signal })
      ]);
      
      if (signal.aborted) return;
      setSetlist(setlistRes.data);
      rememberWork("setlist",setlistRes.data.id);
      setName(setlistRes.data.name);
      setBandName(setlistRes.data.band||"");
      setAllSongs(allSongsRes.data);

      // Load songs in order
      const orderedSongs = [];
      for (const songId of setlistRes.data.song_ids) {
        const song = allSongsRes.data.find(s => s.id === songId);
        if (song) orderedSongs.push(song);
      }
      setSongs(orderedSongs);
      setLoading(false);
    } catch (error) {
      if (signal.aborted || axios.isCancel(error)) return;
      console.error("Error loading data:", error);
      toast.error("Failed to load set list");
      setLoading(false);
    }
  };
    loadData();
    return () => controller.abort();
  }, [id]);

  const calculateTotalTime = (songsList) => {
    let totalSeconds = 0;
    songsList.forEach(song => {
      if (song.duration) {
        const parts = song.duration.split(':');
        if (parts.length === 2) {
          totalSeconds += parseInt(parts[0]) * 60 + parseInt(parts[1]);
        }
      }
    });
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${mins}:${String(secs).padStart(2, '0')}`;
  };



  const saveSetList = async () => {
    try {
      const {data}=await axios.put(`${API}/setlists/${id}`, {
        name,
        band: bandName,
        song_ids: songs.map(s => s.id)
      });
      setSetlist(data);
      toast.success("Set list saved!");
      return true;
    } catch (error) {
      console.error("Error saving set list:", error);
      toast.error("Failed to save set list");
      return false;
    }
  };

  const addSongToSetList = (song) => {
    if (!songs.find(s => s.id === song.id)) {
      setSongs([...songs, song]);
    }
    setShowAddSongModal(false);
  };

  const removeSongFromSetList = (songId) => {
    setSongs(songs.filter(s => s.id !== songId));
  };

  const openSongEditor = (songId) => {
    if(!dirty||window.confirm('Discard unsaved setlist changes?'))navigate(`/song/${songId}`);
  };
  const duplicateSetlist=async()=>{
    if(!setlist||busy)return;
    if(dirty&&!window.confirm('Duplicate the last saved setlist, discarding unsaved changes?'))return;
    setBusy(true);
    try{const {data}=await axios.post(`${API}/setlists`,{name:setlist.name+' (Copy)',song_ids:setlist.song_ids||[],band:setlist.band||'',venue:setlist.venue||'',gig_date:setlist.gig_date||'',show_notes:setlist.show_notes||''});
      try{localStorage.setItem('stagehand.last-setlist',data.id);}catch{}toast.success('Setlist duplicated');navigate(`/setlist/${data.id}`);
    }catch(e){toast.error('Failed to duplicate setlist');}finally{setBusy(false);}
  };
  const deleteSetlist=async()=>{
    if(!setlist||busy||!window.confirm(`Delete "${setlist.name}"? Songs will remain in the library.`))return;
    setBusy(true);
    try{await axios.delete(`${API}/setlists/${id}`);try{if(localStorage.getItem('stagehand.last-setlist')===id)localStorage.removeItem('stagehand.last-setlist');}catch{}toast.success('Setlist deleted');navigate('/');}
    catch(e){toast.error('Failed to delete setlist');}finally{setBusy(false);}
  };

  const moveSong = (index, direction) => {
    const newSongs = [...songs];
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    
    if (targetIndex < 0 || targetIndex >= newSongs.length) return;
    
    [newSongs[index], newSongs[targetIndex]] = [newSongs[targetIndex], newSongs[index]];
    setSongs(newSongs);
  };

  const handleDragStart = (e, index) => {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/html', index);
  };

  const handleDragOver = (e, index) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  };

  const handleDrop = (e, dropIndex) => {
    e.preventDefault();
    const dragIndex = parseInt(e.dataTransfer.getData('text/html'));
    
    if (dragIndex === dropIndex) return;
    
    const newSongs = [...songs];
    const draggedSong = newSongs[dragIndex];
    newSongs.splice(dragIndex, 1);
    newSongs.splice(dropIndex, 0, draggedSong);
    setSongs(newSongs);
  };

  const openTeleprompter = async () => {
    const popup = window.open('', '_blank', 'width=1200,height=800');
    if (!popup) { toast.error('Allow pop-ups to open the teleprompter'); return; }
    if (await saveSetList()) popup.location.href = `/prompter/${id}`;
    else popup.close();
  };

  const openPrintView = () => {
    const url = `/setlist/${id}/print`;
    window.open(url, '_blank');
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-zinc-400 font-mono">LOADING...</div>
      </div>
    );
  }

  const availableSongs = allSongs.filter(focus.song).filter(s => !songs.find(song => song.id === s.id));

  return (
    <div className="min-h-screen p-4 md:p-8 lg:p-12">
      <div className="max-w-5xl mx-auto">
        {/* Header */}
        <div className="mb-8">
          <button
            data-testid="back-to-dashboard"
            onClick={() => {if(!dirty||window.confirm('Discard unsaved setlist changes?'))navigate('/');}}
            className="text-zinc-400 hover:text-white transition-colors mb-4 flex items-center gap-2 text-sm"
          >
            <ArrowLeft size={18} strokeWidth={1.5} />
            <div className="flex items-center gap-2">
              <div className="w-6 h-6 bg-gradient-to-br from-amber-500 to-violet-600 rounded flex items-center justify-center">
                <Music size={14} className="text-white" strokeWidth={2.5} />
              </div>
              <span className="font-oswald uppercase tracking-wider">StageHand</span>
            </div>
          </button>

          <div className="flex items-start justify-between gap-4 mb-6">
            <input
              data-testid="setlist-name-edit"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="flex-1 bg-transparent border-b-2 border-zinc-800 focus:border-yellow-400 outline-none text-4xl md:text-6xl font-oswald font-bold tracking-tighter uppercase text-white px-0 py-2 transition-colors"
            />
          </div>

          <label className="block mb-4 text-sm text-zinc-400">Setlist band<select aria-label="Setlist band" value={bandName} onChange={e=>setBandName(e.target.value)} className="block mt-1 bg-zinc-900 border border-zinc-700 rounded p-2 text-white max-w-full"><option value="">Unassigned</option>{bandName&&!focus.bands.some(b=>b.name===bandName)&&<option value={bandName}>{bandName}</option>}{focus.bands.filter(b=>b.name.length<=100).map(b=><option key={b.id} value={b.name}>{b.name}</option>)}</select></label>
          <div className="flex flex-wrap gap-3">
            <button
              data-testid="save-setlist-btn"
              onClick={saveSetList}
              title="Save Changes"
              className="rounded-none bg-zinc-800 text-zinc-400 hover:text-yellow-400 hover:bg-zinc-700 border border-zinc-700 p-2 transition-colors"
            >
              <Save size={18} strokeWidth={2} />
            </button>
            <button
              data-testid="print-setlist-btn"
              onClick={openPrintView}
              title="Print View"
              className="rounded-none bg-zinc-800 text-zinc-400 hover:text-blue-400 hover:bg-zinc-700 border border-zinc-700 p-2 transition-colors"
            >
              <Printer size={18} strokeWidth={1.5} />
            </button>
            <button
              data-testid="open-teleprompter-btn"
              onClick={openTeleprompter}
              className="rounded-none font-oswald uppercase tracking-wider font-bold bg-green-600 text-white hover:bg-green-700 transition-all active:scale-95 border-2 border-transparent px-6 py-3 flex items-center gap-2"
            >
              <Play size={20} strokeWidth={2.5} />
              Open Teleprompter
            </button>
            <button type="button" disabled={busy||!setlist} className="rounded-lg border border-zinc-700 px-3 py-2 text-sm" onClick={duplicateSetlist} data-testid={`duplicate-setlist-${id}`}>Duplicate</button>
            <button type="button" disabled={busy||!setlist} className="rounded-lg border border-zinc-700 px-3 py-2 text-sm text-red-400" onClick={deleteSetlist} data-testid={`delete-setlist-${id}`}>Delete</button>
            {dirty&&<span className="text-xs text-amber-400 self-center">Unsaved changes</span>}
            <a href={`/charts?setlist=${encodeURIComponent(id)}`} target="_blank" rel="noopener noreferrer" className="rounded-lg border border-zinc-700 px-3 py-2 text-sm self-center" title="Print key reference for the last saved setlist">Key sheet ↗</a>
          </div>
        </div>

        {/* Songs List */}
        <div className="mb-8">
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-2xl font-oswald font-bold uppercase text-white">
              Songs [{songs.length}] / {calculateTotalTime(songs)}
            </h2>
            <button
              data-testid="add-song-to-setlist-btn"
              onClick={() => setShowAddSongModal(true)}
              className="rounded-none font-oswald uppercase tracking-wider font-bold bg-zinc-800 text-white hover:bg-zinc-700 border-2 border-zinc-700 px-6 py-3 flex items-center gap-2"
            >
              <Plus size={20} strokeWidth={1.5} />
              Add Song
            </button>
          </div>

          {songs.length === 0 ? (
            <div className="bg-zinc-900 border border-zinc-800 rounded-none p-12 text-center">
              <p className="text-zinc-500 text-lg">No songs in this set list. Add some!</p>
            </div>
          ) : (
            <div className="space-y-3">
              {songs.map((song, index) => (
                <div
                  key={song.id}
                  data-testid={`setlist-song-${song.id}`}
                  draggable
                  onDragStart={(e) => handleDragStart(e, index)}
                  onDragOver={(e) => handleDragOver(e, index)}
                  onDrop={(e) => handleDrop(e, index)}
                  onDoubleClick={() => openSongEditor(song.id)}
                  className="bg-zinc-900 border border-zinc-800 rounded-none p-4 flex items-center gap-4 group hover:border-zinc-700 transition-colors cursor-move"
                  title="Double-click to edit song"
                >
                  <div className="flex items-center text-zinc-600 group-hover:text-zinc-400 transition-colors">
                    <GripVertical size={20} strokeWidth={1.5} />
                  </div>

                  <div className="font-mono text-sm text-zinc-500 w-8">
                    {String(index + 1).padStart(2, '0')}
                  </div>

                  <div className="flex-1">
                    <div className="font-bold text-white">{song.name}</div>
                    {song.artist && (
                      <div className="text-sm text-zinc-400">{song.artist}</div>
                    )}
                  </div>

                  <div className="flex gap-2 text-xs font-mono text-zinc-500">
                    {song.key && <span className="bg-zinc-800 px-2 py-1 border border-zinc-700">KEY: {song.key}</span>}
                    {song.tempo && <span className="bg-zinc-800 px-2 py-1 border border-zinc-700">BPM: {song.tempo}</span>}
                    {song.duration && <span className="bg-zinc-800 px-2 py-1 border border-zinc-700">DUR: {song.duration}</span>}
                    {song.audio_file && (
                      <span className="bg-green-900 text-green-300 px-2 py-1 border border-green-700 flex items-center gap-1" title="Has practice track">
                        <Music size={12} strokeWidth={1.5} />
                        AUDIO
                      </span>
                    )}
                  </div>

                  <button
                    data-testid={`remove-song-${song.id}`}
                    onClick={() => removeSongFromSetList(song.id)}
                    className="text-zinc-600 hover:text-red-500 transition-colors"
                  >
                    <X size={20} strokeWidth={1.5} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Add Song Modal */}
      {showAddSongModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-zinc-900 border-2 border-yellow-400 rounded-none p-8 max-w-2xl w-full max-h-[80vh] overflow-y-auto">
            <h3 className="text-2xl font-oswald font-bold uppercase mb-6 text-yellow-400">
              Add Song to Set List
            </h3>

            {availableSongs.length === 0 ? (
              <p className="text-zinc-500 mb-6">No more songs available. Create more songs first!</p>
            ) : (
              <div className="space-y-3 mb-6">
                {availableSongs.map((song) => (
                  <div
                    key={song.id}
                    data-testid={`available-song-${song.id}`}
                    onClick={() => addSongToSetList(song)}
                    className="bg-zinc-950 border border-zinc-800 rounded-none p-4 cursor-pointer hover:border-yellow-400 transition-colors"
                  >
                    <div className="font-bold text-white">{song.name}</div>
                    {song.artist && (
                      <div className="text-sm text-zinc-400">{song.artist}</div>
                    )}
                  </div>
                ))}
              </div>
            )}

            <button
              data-testid="close-add-song-modal"
              onClick={() => setShowAddSongModal(false)}
              className="w-full rounded-none font-oswald uppercase tracking-wider font-bold bg-zinc-800 text-white hover:bg-zinc-700 border-2 border-zinc-700 px-6 py-3"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
