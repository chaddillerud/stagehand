import {listenSite,playerHeight} from "../listen.mjs";
import YouTubeTrack, {youtubeIdFromEmbed} from "../components/YouTubeTrack";
import { useState, useEffect, useRef } from "react";
import {rememberWork} from "../home.mjs";
import {useBandFocus} from "../components/BandFocus";
import { useParams, useNavigate } from "react-router-dom";
import axios from "axios";
import { ArrowLeft, Save, Trash2, Wand2, Upload, Music, X, Loader2, Mic } from "lucide-react";
import { toast } from "sonner";
import LyricFormatter from "../components/LyricFormatter";
import ChordChart from "../components/ChordChart";
import TabView from "../components/TabView";
import ScoreView from "../components/ScoreView";
import {DISPLAY_OPTIONS} from "../performanceDisplay.mjs";
import {normalizeTab} from "../tabs.mjs";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const API = `${BACKEND_URL}/api`;

export default function SongEditor() {
  const { id } = useParams();
  const navigate = useNavigate();
  const isNew = id === 'new';
  const focus=useBandFocus();
  const audioInputRef = useRef(null);
  const pendingFileRef = useRef(null);

  const [name, setName] = useState("");
  const [artist, setArtist] = useState("");
  const [songKey, setSongKey] = useState("");
  const [tempo, setTempo] = useState("");
  const [duration, setDuration] = useState("");
  const [notes, setNotes] = useState("");
  const [lyrics, setLyrics] = useState("");
  const [listenLink, setListenLink] = useState("");
  const [linkProblem, setLinkProblem] = useState("");
  const [section,setSection]=useState(isNew?'details':'music');
  const [loaded,setLoaded]=useState(null);
  useEffect(() => { setLinkProblem(""); }, [loaded?.listen_embed]);
  const [saving,setSaving]=useState(false);
  const [loadError,setLoadError]=useState(false);
  const [chart,setChart]=useState(''),[chartKey,setChartKey]=useState(''),[tab,setTab]=useState(''),[source,setSource]=useState('');
  const [capo,setCapo]=useState(''),[tuning,setTuning]=useState(''),[display,setDisplay]=useState('lyrics');
  const [pdfOpen,setPdfOpen]=useState(false);
  const [audioFile, setAudioFile] = useState("");
  const [audioStatus, setAudioStatus] = useState("checking");
  const [loading, setLoading] = useState(!isNew);
  const [showFormatter, setShowFormatter] = useState(false);
  const [uploadingAudio, setUploadingAudio] = useState(false);
  const [showTranscribeConfirm, setShowTranscribeConfirm] = useState(false);
  const [detecting, setDetecting] = useState(false);

  // Chords detected from a recording, placed over this song's saved lyrics. Fills the draft; nothing is saved here.
  const chordsFromRecording = async (file) => {
    if (isNew || detecting) return;
    if (lyrics !== (loaded?.lyrics || '')) { toast.error('Save your lyric changes first: chords are placed over the saved lyrics.'); return; }
    if (chart.trim() && !window.confirm('Replace the chord chart draft with chords from this recording?')) return;
    const form = new FormData();
    if (file) form.append('file', file);
    setDetecting(true);
    try {
      const {data} = await axios.post(`${API}/songs/${encodeURIComponent(id)}/chords-from-audio`, form, {headers: {'Content-Type': 'multipart/form-data'}});
      setChart(data.chord_chart); setChartKey(data.chart_key || chartKey);
      const switched = data.placement !== 'chords-only' && display === 'lyrics';
      if (switched) setDisplay('chart');
      (data.placement === 'timed' ? toast.success : toast.warning)(`${data.message}${switched ? ' Performance display set to Chords & lyrics.' : ''} Review, then Save.`, {duration: 9000});
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Could not detect chords');
    } finally {
      setDetecting(false);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
  const loadSong = async () => {
    const signal = controller.signal;
    try {
      const response = await axios.get(`${API}/songs/${id}`, { signal });
      if (signal.aborted) return;
      const song = response.data;
      setLoaded(song);setLoadError(false);rememberWork("song",song.id);
      setChart(song.chord_chart||'');setChartKey(song.chart_key||'');setTab(song.tab_text||'');setSource(song.tab_source_url||'');
      setCapo(song.capo||'');setTuning(song.tuning||'');setDisplay(song.performance_display||'lyrics');
      setName(song.name);
      setArtist(song.artist || "");
      setListenLink(song.source_url || "");
      setLinkProblem("");
      setSongKey(song.key || "");
      setTempo(song.tempo || "");
      setDuration(song.duration || "");
      setNotes(song.notes || "");
      setLyrics(song.lyrics || "");
      setAudioFile(song.audio_file || "");
      setLoading(false);
    } catch (error) {
      if (signal.aborted || axios.isCancel(error)) return;
      console.error("Error loading song:", error);
      setLoadError(true);toast.error("Failed to load song");
      setLoading(false);
    }
  };
    if (!isNew) loadSong();
    return () => controller.abort();
  }, [id, isNew]);



  const handleAudioUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Validate file type
    const allowedTypes = ['audio/mpeg', 'audio/wav', 'audio/mp4', 'audio/x-m4a', 'audio/ogg', 'audio/flac', 'audio/aac'];
    if (!allowedTypes.some(type => file.type.includes(type.split('/')[1]))) {
      toast.error("Please upload an audio file (MP3, WAV, M4A, OGG, FLAC)");
      return;
    }

    // Check file size (50MB max)
    if (file.size > 50 * 1024 * 1024) {
      toast.error("File too large. Maximum size: 50MB");
      return;
    }

    // If song already has lyrics, ask if user wants to transcribe
    if (lyrics.trim()) {
      pendingFileRef.current = file;
      setShowTranscribeConfirm(true);
    } else {
      // No existing lyrics - transcribe by default
      await doAudioUpload(file, true);
    }
  };

  const doAudioUpload = async (file, shouldTranscribe) => {
    setUploadingAudio(true);
    const formData = new FormData();
    formData.append('file', file);

    try {
      const response = await axios.post(
        `${API}/songs/${id}/audio?transcribe=${shouldTranscribe}`, 
        formData,
        { headers: { 'Content-Type': 'multipart/form-data' } }
      );
      
      setAudioFile(response.data.audio_file);
      setLoaded(old=>old?{...old,audio_file:response.data.audio_file,...(response.data.duration?{duration:response.data.duration}:{}),...(response.data.lyrics?{lyrics:response.data.lyrics}:{})}:old);
      
      // Update duration if extracted from audio
      if (response.data.duration) {
        setDuration(response.data.duration);
      }
      
      // Update lyrics if transcribed
      if (response.data.lyrics) {
        setLyrics(response.data.lyrics);
        toast.success(`Practice track uploaded! Duration: ${response.data.duration || 'N/A'} | Lyrics transcribed!`);
      } else if (response.data.duration) {
        toast.success(`Practice track uploaded! Duration: ${response.data.duration}`);
      } else {
        toast.success("Practice track uploaded!");
      }
    } catch (error) {
      console.error("Error uploading audio:", error);
      toast.error(error.response?.data?.detail || "Failed to upload audio");
    } finally {
      setUploadingAudio(false);
      pendingFileRef.current = null;
      if (audioInputRef.current) {
        audioInputRef.current.value = '';
      }
    }
  };

  const handleTranscribeConfirm = async (shouldTranscribe) => {
    setShowTranscribeConfirm(false);
    if (pendingFileRef.current) {
      await doAudioUpload(pendingFileRef.current, shouldTranscribe);
    }
  };

  const handleDeleteAudio = async () => {
    if (!window.confirm("Remove practice track from this song?")) return;

    try {
      await axios.delete(`${API}/songs/${id}/audio`);
      setAudioFile("");
      toast.success("Practice track removed");
    } catch (error) {
      console.error("Error deleting audio:", error);
      toast.error("Failed to remove audio");
    }
  };

  const draft={name,artist,key:songKey,tempo,duration,notes,lyrics,chord_chart:chart,chart_key:chartKey,tab_text:tab,tab_source_url:source,source_url:listenLink.trim(),capo,tuning,performance_display:display};
  const dirty=isNew?Object.entries(draft).some(([k,v])=>k==='performance_display'?v!=='lyrics':!!v):!!loaded&&Object.entries(draft).some(([k,v])=>v!==(loaded[k]??(k==='performance_display'?'lyrics':'')));
  useEffect(()=>{if(!dirty)return;const guard=e=>{e.preventDefault();e.returnValue='';};window.addEventListener('beforeunload',guard);return()=>window.removeEventListener('beforeunload',guard);},[dirty]);
  const saveSong = async (formattedLyrics) => {
    if(saving||loadError||(!isNew&&!loaded))return;
    if(!name.trim()){toast.error('Song name is required');setSection('details');return;}
    const data={...draft,lyrics:typeof formattedLyrics==='string'?formattedLyrics:lyrics};
    if(data.chord_chart.trim()&&(isNew||data.chord_chart!==loaded?.chord_chart||data.chart_key!==loaded?.chart_key)&&!/^[A-G][#b]?m?$/.test(data.chart_key)){toast.error('Confirm the chord-shape key for your chart (e.g. G or Am).');setSection('music');return;}
    try{data.tab_text=normalizeTab(data.tab_text);}catch(e){toast.error(e.message);return;}
    const payload=isNew?{...data,bands:focus.name?[focus.name]:[]}:Object.fromEntries(Object.entries(data).filter(([k,v])=>v!==(loaded[k]??(k==='performance_display'?'lyrics':''))));
    if(!isNew&&!Object.keys(payload).length){toast.success('No changes to save');return;}
    setSaving(true);
    try{
      if(!isNew){const current=(await axios.get(`${API}/songs/${id}`)).data;if(Object.keys(payload).some(k=>(current[k]??(k==='performance_display'?'lyrics':''))!==(loaded[k]??(k==='performance_display'?'lyrics':''))))throw new Error('Song changed elsewhere. Reload before saving.');}
      const response=isNew?await axios.post(`${API}/songs`,payload):await axios.put(`${API}/songs/${id}`,payload);
      setLoaded(response.data);toast.success(isNew?'Song created!':'Song saved!');
      if(isNew)navigate(`/song/${response.data.id}`);
    }catch(error){toast.error(typeof error.response?.data?.detail==='string'?error.response.data.detail:error.message||'Failed to save song');}finally{setSaving(false);}
  };
  const leave=()=>{if(!dirty||window.confirm('Discard unsaved song changes?'))navigate('/songs');};

  const deleteSong = async () => {
    if (!window.confirm("Delete this song? It will be removed from all set lists.")) return;

    try {
      await axios.delete(`${API}/songs/${id}`);
      toast.success("Song deleted");
      navigate('/songs');
    } catch (error) {
      console.error("Error deleting song:", error);
      toast.error("Failed to delete song");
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
      <div className="max-w-4xl mx-auto">
        {/* Header */}
        <div className="mb-8">
          <button
            data-testid="back-to-dashboard-from-song"
            onClick={leave}
            className="text-zinc-400 hover:text-white transition-colors mb-6 flex items-center gap-2 text-sm group"
          >
            <ArrowLeft size={18} strokeWidth={1.5} className="group-hover:-translate-x-1 transition-transform" />
            <div className="flex items-center gap-2">
              <div className="w-6 h-6 bg-gradient-to-br from-amber-500 to-violet-600 rounded flex items-center justify-center">
                <Music size={14} className="text-white" strokeWidth={2.5} />
              </div>
              <span className="font-oswald uppercase tracking-wider">StageHand</span>
            </div>
          </button>

          <div className="flex items-start justify-between gap-6">
            <div>
              <h1 className="text-3xl md:text-4xl font-oswald font-bold tracking-tight text-white mb-2">
                {isNew ? 'Create New Song' : name || 'Edit Song'}
              </h1>
              {!isNew && artist && (
                <p className="text-zinc-500 text-lg">{artist}</p>
              )}
            </div>
            
            <div className="flex gap-3">
              <button
                data-testid="save-song-btn"
                onClick={()=>saveSong()}
                disabled={saving||uploadingAudio||loadError}
                className="btn-primary rounded-lg px-5 py-2.5 flex items-center gap-2 font-oswald uppercase tracking-wider text-sm"
              >
                <Save size={18} strokeWidth={2} />
                {saving?'Saving…':isNew ? 'Create' : 'Save song'}
              </button>
              {!isNew && (
                <button
                  data-testid="delete-song-btn"
                  onClick={deleteSong}
                  className="bg-zinc-800 hover:bg-red-600 text-zinc-400 hover:text-white rounded-lg px-4 py-2.5 flex items-center gap-2 font-oswald uppercase tracking-wider text-sm transition-all"
                >
                  <Trash2 size={18} strokeWidth={1.5} />
                </button>
              )}
            </div>
          </div>
        </div>

        {loadError&&<p role="alert" className="text-red-400 mb-4">Unable to load this song. Reload before editing.</p>}
        <div className="flex flex-wrap gap-2 mb-5" role="group" aria-label="Song sections">{[['music','Music'],['details','Details'],['audio','Audio'],['history','History']].map(([v,label])=><button key={v} type="button" aria-pressed={section===v} className={`rounded-lg px-4 py-2 border ${section===v?'border-amber-500 text-amber-300':'border-zinc-700'}`} onClick={()=>setSection(v)}>{label}</button>)}{dirty&&<span className="text-xs text-amber-400 self-center">Unsaved changes</span>}</div>
        {/* Form */}
        <div className="space-y-6">
          <div hidden={section!=='details'} className="space-y-6">
          {/* Basic Info Card */}
          <div className="bg-zinc-900/50 border border-zinc-800 rounded-xl p-6">
            <h2 className="text-sm font-oswald uppercase tracking-wider text-zinc-500 mb-5 flex items-center gap-2">
              <Music size={14} />
              Song Details
            </h2>
            
            <div className="space-y-5">
              {/* Song Name */}
              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-2">
                  Song Name <span className="text-amber-500">*</span>
                </label>
                <input
                  data-testid="song-name-input"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Enter song name"
                  className="w-full bg-zinc-950/50 border border-zinc-800 rounded-lg px-4 py-3 text-white text-lg placeholder:text-zinc-600 focus:ring-2 focus:ring-amber-500/50 focus:border-amber-500 outline-none transition-all"
                />
              </div>

              {/* Artist */}
              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-2">
                  Artist
                </label>
                <input
                  data-testid="song-artist-input"
                  type="text"
                  value={artist}
                  onChange={(e) => setArtist(e.target.value)}
                  placeholder="Enter artist name"
                  className="w-full bg-zinc-950/50 border border-zinc-800 rounded-lg px-4 py-3 text-white placeholder:text-zinc-600 focus:ring-2 focus:ring-amber-500/50 focus:border-amber-500 outline-none transition-all"
                />
              </div>
              {/* Key, Tempo, Duration */}
              <div className="grid grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-2">
                    Key
                  </label>
                  <input
                    data-testid="song-key-input"
                    type="text"
                    value={songKey}
                    onChange={(e) => setSongKey(e.target.value)}
                    placeholder="C, Am, F#"
                    className="w-full bg-zinc-950/50 border border-zinc-800 rounded-lg px-4 py-3 text-white placeholder:text-zinc-600 focus:ring-2 focus:ring-amber-500/50 focus:border-amber-500 outline-none transition-all text-center font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-2">
                    BPM
                  </label>
                  <input
                    data-testid="song-tempo-input"
                    type="text"
                    value={tempo}
                    onChange={(e) => setTempo(e.target.value)}
                    placeholder="120"
                    className="w-full bg-zinc-950/50 border border-zinc-800 rounded-lg px-4 py-3 text-white placeholder:text-zinc-600 focus:ring-2 focus:ring-amber-500/50 focus:border-amber-500 outline-none transition-all text-center font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-2">
                    Duration
                  </label>
                  <input
                    data-testid="song-duration-input"
                    type="text"
                    value={duration}
                    onChange={(e) => setDuration(e.target.value)}
                    placeholder="3:45"
                    className="w-full bg-zinc-950/50 border border-zinc-800 rounded-lg px-4 py-3 text-white placeholder:text-zinc-600 focus:ring-2 focus:ring-amber-500/50 focus:border-amber-500 outline-none transition-all text-center font-mono"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Notes Card */}
          <div className="bg-zinc-900/50 border border-zinc-800 rounded-xl p-6">
            <h2 className="text-sm font-oswald uppercase tracking-wider text-zinc-500 mb-4">
              Performance Notes
            </h2>
            <textarea
              data-testid="song-notes-input"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Add any notes, reminders, or special instructions for this song..."
              rows={3}
              className="w-full bg-zinc-950/50 border border-zinc-800 rounded-lg px-4 py-3 text-white placeholder:text-zinc-600 focus:ring-2 focus:ring-amber-500/50 focus:border-amber-500 outline-none transition-all resize-none"
            />
          </div>

          <div className="bg-zinc-900/50 border border-zinc-800 rounded-xl p-4 grid sm:grid-cols-2 gap-3"><label>Capo (fret)<input className="block w-full bg-zinc-950 border border-zinc-700 rounded p-2" maxLength={30} value={capo} onChange={e=>setCapo(e.target.value)}/></label><label>Tuning<input className="block w-full bg-zinc-950 border border-zinc-700 rounded p-2" maxLength={100} value={tuning} onChange={e=>setTuning(e.target.value)}/></label><p className="text-sm text-zinc-400 sm:col-span-2">Bands: {loaded?.bands?.join(', ')||'Not assigned'} · <a className="text-amber-300" href="/repertoire" target="_blank" rel="noreferrer">Manage repertoire</a></p></div>
          </div>
          <div hidden={section!=='audio'} className="space-y-6">{isNew&&<p>Save the song before adding a recording.</p>}
          {/* Practice Track Card */}
          {!isNew && (
            <div className="bg-zinc-900/50 border border-zinc-800 rounded-xl p-6">
              <h2 className="text-sm font-oswald uppercase tracking-wider text-zinc-500 mb-4 flex items-center gap-2">
                <Music size={14} className="text-emerald-500" />
                Practice Track
              </h2>
              
              {audioFile ? (
                <div className="bg-emerald-950/30 border border-emerald-800/50 rounded-lg p-4">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 bg-emerald-600/20 rounded-lg flex items-center justify-center">
                        <Music size={20} className="text-emerald-400" />
                      </div>
                      <div>
                        <div className="text-white font-medium text-sm">{audioStatus === 'ready' ? 'Practice track ready' : audioStatus === 'error' ? 'Recording unavailable — replace it, or use a listen link below' : 'Checking recording…'}</div>
                        <div className="text-xs text-zinc-500 font-mono truncate max-w-xs">{audioFile}</div>
                      </div>
                    </div>
                    <button
                      data-testid="delete-audio-btn"
                      onClick={handleDeleteAudio}
                      className="text-zinc-500 hover:text-red-400 transition-colors p-2 hover:bg-red-500/10 rounded-lg"
                      title="Remove audio"
                    >
                      <X size={18} strokeWidth={1.5} />
                    </button>
                  </div>
                  <audio
                    controls
                    className="w-full h-10 rounded"
                    key={audioFile}
                    preload="metadata"
                    onLoadStart={() => setAudioStatus('checking')}
                    onLoadedMetadata={() => setAudioStatus('ready')}
                    onError={() => setAudioStatus('error')}
                    src={`${API}/audio/${encodeURIComponent(audioFile)}`}
                  >
                    Your browser does not support the audio element.
                  </audio>
                  <input ref={audioInputRef} type="file" accept=".mp3,.wav,.m4a,.ogg,.flac,.aac,audio/*" onChange={handleAudioUpload} className="hidden" id="replace-audio" disabled={uploadingAudio}/>
                  <label htmlFor="replace-audio" className={`mt-3 inline-block rounded border border-zinc-600 px-3 py-2 text-sm ${uploadingAudio ? 'pointer-events-none opacity-50' : 'cursor-pointer'}`}>
                    {uploadingAudio ? 'Uploading…' : 'Replace practice recording'}
                  </label>
                </div>
              ) : (
                <div className="border-2 border-dashed border-zinc-800 rounded-lg p-8 text-center hover:border-zinc-700 transition-colors">
                  <input
                    ref={audioInputRef}
                    type="file"
                    accept=".mp3,.wav,.m4a,.ogg,.flac,.aac,audio/*"
                    onChange={handleAudioUpload}
                    className="hidden"
                    id="audio-upload"
                    data-testid="audio-upload-input"
                  />
                  <label
                    htmlFor="audio-upload"
                    className={`cursor-pointer flex flex-col items-center gap-3 ${uploadingAudio ? 'pointer-events-none opacity-50' : ''}`}
                  >
                    {uploadingAudio ? (
                      <>
                        <Loader2 size={32} className="text-amber-400 animate-spin" />
                        <span className="text-zinc-400 text-sm">Uploading & processing...</span>
                      </>
                    ) : (
                      <>
                        <div className="w-12 h-12 bg-zinc-800 rounded-lg flex items-center justify-center">
                          <Upload size={24} className="text-zinc-500" />
                        </div>
                        <div>
                          <span className="text-zinc-300 text-sm block">Drop audio file or click to upload</span>
                          <span className="text-xs text-zinc-600">MP3, WAV, M4A, OGG, FLAC • Max 50MB</span>
                        </div>
                      </>
                    )}
                  </label>
                </div>
              )}
              <p className="text-xs text-zinc-600 mt-3">
                Audio will be available in Practice Mode during teleprompter playback
              </p>
            </div>
          )}
          {/* Listen link: plays in the song page and on shared set lists when there is no uploaded recording */}
          {!isNew && (
              <div className="bg-zinc-900/50 border border-zinc-800 rounded-xl p-6">
                <h2 className="text-sm font-oswald uppercase tracking-wider text-zinc-500 mb-1 flex items-center gap-2">
                  <Music size={14} className="text-amber-400" />
                  Listen from a link
                </h2>
                <p className="text-xs text-zinc-500 mb-3">No recording? Paste a YouTube, Bandcamp, Apple Music, Spotify or SoundCloud link. It plays here and on shared set lists.</p>
                <label htmlFor="song-listen-link" className="sr-only">Listen link</label>
                <input
                  id="song-listen-link"
                  data-testid="song-listen-link-input"
                  type="url"
                  inputMode="url"
                  value={listenLink}
                  onChange={(e) => setListenLink(e.target.value)}
                  placeholder="https://…"
                  className="w-full bg-zinc-950/50 border border-zinc-800 rounded-lg px-4 py-3 text-white placeholder:text-zinc-600 focus:ring-2 focus:ring-amber-500/50 focus:border-amber-500 outline-none transition-all"
                />
                {listenLink.trim() && !/^https:\/\/\S+$/.test(listenLink.trim()) && <p className="text-xs text-red-300 mt-1">Use a full https:// link.</p>}
                {loaded?.source_url && listenLink.trim() === loaded.source_url && (
                  <div className="mt-2 space-y-1">
                    {youtubeIdFromEmbed(loaded.listen_embed) ? (
                      <>
                        <YouTubeTrack key={loaded.listen_embed} videoId={youtubeIdFromEmbed(loaded.listen_embed)} title={`${loaded.name} on YouTube`}
                          className="w-full max-w-[560px] aspect-video bg-black rounded-lg overflow-hidden"
                          onError={(why) => setLinkProblem(why)} />
                        {linkProblem ? <p data-testid="listen-link-problem" className="text-sm text-red-300">{linkProblem} Practice Mode cannot play this link.</p>
                          : <p className="text-xs text-emerald-400">Practice Mode plays this link when the song has no recording (needs internet).</p>}
                      </>
                    ) : playerHeight(loaded.listen_embed) !== null ? (
                      <iframe data-testid="song-listen-player" src={loaded.listen_embed} title={`${loaded.name} on ${listenSite(loaded.source_url)}`} loading="lazy"
                        referrerPolicy="strict-origin-when-cross-origin" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen
                        style={{display:"block",width:"100%",maxWidth:560,border:0,borderRadius:8,...(playerHeight(loaded.listen_embed)?{height:playerHeight(loaded.listen_embed)}:{aspectRatio:"16 / 9"})}} />
                    ) : (
                      <p className="text-xs text-zinc-500">No player for this link; open it to listen.</p>
                    )}
                    <a data-testid="song-source-link" href={loaded.source_url} target="_blank" rel="noopener noreferrer" className="inline-block text-sm text-amber-300 underline">
                      Open on {listenSite(loaded.source_url)}
                    </a>
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-3 mt-2">
                  {listenLink.trim() !== (loaded?.source_url || "") && (
                    <button type="button" data-testid="save-listen-link-btn" className="btn-primary rounded px-3 py-2 text-sm" disabled={saving || (!!listenLink.trim() && !/^https:\/\/\S+$/.test(listenLink.trim()))} onClick={() => saveSong()}>
                      {saving ? "Saving…" : listenLink.trim() ? "Save link" : "Remove link"}
                    </button>
                  )}
                  <a className="text-sm text-amber-300 underline" target="_blank" rel="noopener noreferrer"
                    href={`https://www.youtube.com/results?search_query=${encodeURIComponent([name, artist].filter(Boolean).join(" "))}`}>
                    Search YouTube for “{[name, artist].filter(Boolean).join(" – ")}”
                  </a>
                </div>
              </div>
          )}

          </div>
          <div hidden={section!=='music'} className="space-y-4">
            <div className="rounded-xl border border-zinc-800 p-4 space-y-2"><label className="block">Preferred performance display<select className="block w-full bg-zinc-950 border border-zinc-700 rounded p-2 mt-1" value={display} onChange={e=>setDisplay(e.target.value)}>{DISPLAY_OPTIONS.map(([v,label])=><option key={v} value={v}>{label}</option>)}</select></label><p className="text-xs text-zinc-400">Used automatically in the teleprompter. Prepare offline sets to download their PDF pages. Unavailable formats fall back to saved content.</p></div>
            <div className="rounded-xl border border-zinc-800 p-4 space-y-3"><div className="flex flex-wrap items-center gap-3"><div className="flex-1"><h2 className="font-semibold">Original chord sheet</h2><p className="text-sm text-zinc-400">{loaded?.score_file?`${loaded.score_pages} PDF page(s) attached`:'No PDF attached'}</p></div>{loaded?.score_file&&<><button className="btn-secondary rounded p-2" onClick={()=>setPdfOpen(v=>!v)}>{pdfOpen?'Hide':'View'} PDF</button><a className="btn-secondary rounded p-2" href={`${API}/scores/${encodeURIComponent(id)}/download`}>Download</a></>}{!isNew&&<button className="btn-secondary rounded p-2" onClick={()=>{if(!dirty||window.confirm('Discard unsaved changes and open Import?'))navigate(`/music-import?song=${encodeURIComponent(id)}`);}}>Import music</button>}</div>{pdfOpen&&loaded?.score_file&&<ScoreView song={loaded}/>}</div>
            <details className="rounded-xl border border-zinc-800 p-4 space-y-3"><summary className="cursor-pointer font-semibold">Editable chord chart {chart?'· saved/draft':'· empty'}</summary><label className="block">Chord-shape key<input value={chartKey} onChange={e=>setChartKey(e.target.value)} placeholder="G or Am" className="block bg-zinc-950 border border-zinc-700 rounded p-2" maxLength={8}/></label><textarea aria-label="ChordPro chart" value={chart} onChange={e=>setChart(e.target.value)} rows={14} maxLength={100000} className="w-full bg-zinc-950 border border-zinc-700 rounded p-2 font-mono" placeholder="[G]Your own lyrics with chords"/><div className="flex gap-3 flex-wrap"><label className="btn-secondary rounded p-2">Load ChordPro<input type="file" accept=".cho,.chopro,.chordpro,.crd,.txt" className="block" onChange={async e=>{const f=e.target.files?.[0];e.target.value='';if(!f)return;if(chart&&!window.confirm('Replace the chart draft?'))return;try{setChart(normalizeTab(await f.text()));}catch(err){toast.error(err.message);}}}/></label>{!isNew&&<a href={`/charts/${encodeURIComponent(id)}`} target="_blank" rel="noreferrer" className="btn-secondary rounded p-2">Advanced transpose / print (saved chart)</a>}{!isNew&&<div className="w-full rounded border border-zinc-700 p-2 space-y-2"><div className="font-semibold">Chords from a recording{detecting&&<Loader2 size={16} className="inline animate-spin ml-2"/>}</div><p className="text-xs text-zinc-400">Detects guitar chords and places them over this song's lyrics. A draft to check by ear.</p><div className="flex gap-3 flex-wrap items-center">{audioFile&&<button type="button" className="btn-secondary rounded p-2" disabled={detecting} onClick={()=>chordsFromRecording(null)}>Use attached recording</button>}<label className="btn-secondary rounded p-2">Choose recording<input type="file" accept=".mp3,.wav,.m4a,.mp4,.ogg,.flac,.aac,audio/*" className="block" disabled={detecting} onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)chordsFromRecording(f);}}/></label></div></div>}</div>{chart&&<ChordChart source={chart} sourceKey={chartKey} targetKey={chartKey}/>}</details>
            <details className="rounded-xl border border-zinc-800 p-4 space-y-3"><summary className="cursor-pointer font-semibold">Tablature / raw chord sheet {tab?'· saved/draft':'· empty'}</summary><label>Source link<input value={source} onChange={e=>setSource(e.target.value)} className="block w-full bg-zinc-950 border border-zinc-700 rounded p-2" maxLength={2000}/></label><textarea aria-label="Tablature" wrap="off" rows={12} maxLength={100000} value={tab} onChange={e=>setTab(e.target.value)} className="w-full bg-zinc-950 border border-zinc-700 rounded p-2 font-mono whitespace-pre"/>{tab&&<TabView text={tab}/>}</details>
          {/* Lyrics Card */}
          <div className="bg-zinc-900/50 border border-zinc-800 rounded-xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-oswald uppercase tracking-wider text-zinc-500">
                Lyrics
              </h2>
              <button
                data-testid="format-lyrics-btn"
                onClick={() => setShowFormatter(true)}
                className="btn-secondary rounded-lg px-4 py-2 flex items-center gap-2 text-xs font-oswald uppercase tracking-wider"
              >
                <Wand2 size={14} strokeWidth={2} />
                Format
              </button>
            </div>
            <textarea
              data-testid="song-lyrics-input"
              value={lyrics}
              onChange={(e) => setLyrics(e.target.value)}
              placeholder="Paste or type lyrics here...

Use [Solo:8] for 8-bar pause markers
Use [Bridge:4] for 4-bar instrumental sections"
              rows={18}
              className="w-full bg-zinc-950/50 border border-zinc-800 rounded-lg px-4 py-4 text-white placeholder:text-zinc-600 font-mono text-sm leading-relaxed focus:ring-2 focus:ring-amber-500/50 focus:border-amber-500 outline-none transition-all resize-none"
            />
            <p className="text-xs text-zinc-600 mt-2">
              Tip: Add <code className="bg-zinc-800 px-1.5 py-0.5 rounded text-amber-400">[Solo:8]</code> markers for instrumental sections (number = bars)
            </p>
          </div>
          </div>
          <div hidden={section!=='history'} className="rounded-xl border border-zinc-800 p-4 space-y-3"><h2 className="font-semibold">Lyric revisions</h2>{!loaded?.lyric_history?.length&&<p className="text-zinc-400">No saved revisions.</p>}{[...(loaded?.lyric_history||[])].reverse().map((r,i)=><details className="border-t border-zinc-800 pt-2" key={i}><summary>{new Date(r.saved_at).toLocaleString()}</summary><pre className="whitespace-pre-wrap text-sm">{r.lyrics}</pre><button className="btn-secondary rounded p-2" onClick={()=>{if(window.confirm('Copy this revision into the lyric draft? Save song to apply.')){setLyrics(r.lyrics);setSection('music');}}}>Restore to draft</button></details>)}<div className="flex gap-3"><a className="text-amber-300" href="/gigs">Performance history</a><a className="text-amber-300" href="/rehearsals">Rehearsals</a></div></div>
        </div>
      </div>

      {/* Lyric Formatter Modal */}
      {showFormatter && (
        <LyricFormatter
          lyrics={lyrics}
          onApply={(formattedLyrics) => setLyrics(formattedLyrics)}
          onApplyAndSave={(formattedLyrics) => {
            setLyrics(formattedLyrics);
            saveSong(formattedLyrics);
          }}
          onClose={() => setShowFormatter(false)}
        />
      )}

      {/* Transcribe Confirmation Modal */}
      {showTranscribeConfirm && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-zinc-900 border-2 border-green-500 rounded-none p-8 max-w-md w-full">
            <div className="flex items-center gap-3 mb-4">
              <Mic size={24} className="text-green-500" />
              <h3 className="text-2xl font-oswald font-bold uppercase text-green-400">
                Transcribe Lyrics?
              </h3>
            </div>
            <p className="text-zinc-400 mb-6">
              This song already has lyrics. Would you like to replace them with transcribed lyrics from the audio?
            </p>
            <div className="bg-zinc-950 border border-zinc-800 p-3 mb-6 text-sm">
              <div className="text-zinc-500">Current lyrics preview:</div>
              <div className="text-zinc-300 font-mono text-xs mt-2 max-h-20 overflow-hidden">
                {lyrics.substring(0, 200)}{lyrics.length > 200 ? '...' : ''}
              </div>
            </div>
            <div className="flex gap-4">
              <button
                data-testid="transcribe-yes"
                onClick={() => handleTranscribeConfirm(true)}
                disabled={uploadingAudio}
                className="flex-1 rounded-none font-oswald uppercase tracking-wider font-bold bg-green-600 text-white hover:bg-green-700 transition-all px-6 py-3 disabled:opacity-50"
              >
                {uploadingAudio ? 'Uploading...' : 'Yes, Transcribe'}
              </button>
              <button
                data-testid="transcribe-no"
                onClick={() => handleTranscribeConfirm(false)}
                disabled={uploadingAudio}
                className="flex-1 rounded-none font-oswald uppercase tracking-wider font-bold bg-zinc-800 text-white hover:bg-zinc-700 border-2 border-zinc-700 px-6 py-3 disabled:opacity-50"
              >
                {uploadingAudio ? 'Uploading...' : 'No, Keep Lyrics'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
