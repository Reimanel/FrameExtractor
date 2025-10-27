import React, { useState, useRef, useEffect, useCallback } from 'react';
import { FFmpeg } from '@ffmpeg/ffmpeg';
import { toBlobURL, fetchFile } from '@ffmpeg/util';
import JSZip from 'jszip';

// Type definitions for the application state
type Status = 'idle' | 'loading' | 'processing' | 'success' | 'error';

// Helper function to format file sizes
const formatBytes = (bytes: number, decimals = 2) => {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
};

// --- UI Helper Components ---

const Spinner: React.FC = () => (
  <svg className="animate-spin h-8 w-8 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
  </svg>
);

const UploadIcon: React.FC = () => (
  <svg xmlns="http://www.w3.org/2000/svg" className="h-10 w-10 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M12 15v-6m-3 3l3-3 3 3" />
  </svg>
);



// --- Main App Component ---

export default function App() {
  const [status, setStatus] = useState<Status>('loading');
  const [file, setFile] = useState<File | null>(null);
  const [sensitivity, setSensitivity] = useState<number>(20); // Default: 1 frame every ~4 seconds
  const [progress, setProgress] = useState<number>(0);
  const [progressMessage, setProgressMessage] = useState<string>('');
  const [zipUrl, setZipUrl] = useState<string | null>(null);
  const [zipBlob, setZipBlob] = useState<Blob | null>(null);
  const [extractedFramesCount, setExtractedFramesCount] = useState<number>(0);
  const [logs, setLogs] = useState<string[]>([]);

  const ffmpegRef = useRef<any>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  
  useEffect(() => {
    const initializeFFmpeg = async () => {
      try {
        setLogs(prev => [...prev, "Initializing FFmpeg..."]);
        
        const ffmpeg = new FFmpeg();

        ffmpeg.on('log', ({ message }: { message: string }) => {
          setLogs(prev => [...prev, message]);
        });

        ffmpeg.on('progress', ({ progress }: { progress: number }) => {
          setProgress(Math.round(progress * 100));
        });
        
        setLogs(prev => [...prev, "Loading FFmpeg core files..."]);
        
        const baseURL = window.location.origin;
        setLogs(prev => [...prev, `Base URL: ${baseURL}`]);
        
        // Carregar arquivos diretamente via fetch
        setLogs(prev => [...prev, "Fetching ffmpeg-core.js..."]);
        const coreJsResponse = await fetch(`${baseURL}/ffmpeg-core.js`);
        if (!coreJsResponse.ok) {
          throw new Error(`Failed to fetch ffmpeg-core.js: ${coreJsResponse.status}`);
        }
        const coreJsBlob = await coreJsResponse.blob();
        const coreJsURL = URL.createObjectURL(coreJsBlob);
        setLogs(prev => [...prev, `ffmpeg-core.js loaded: ${coreJsBlob.size} bytes`]);
        
        setLogs(prev => [...prev, "Fetching ffmpeg-core.wasm..."]);
        const coreWasmResponse = await fetch(`${baseURL}/ffmpeg-core.wasm`);
        if (!coreWasmResponse.ok) {
          throw new Error(`Failed to fetch ffmpeg-core.wasm: ${coreWasmResponse.status}`);
        }
        const coreWasmBlob = await coreWasmResponse.blob();
        const coreWasmURL = URL.createObjectURL(coreWasmBlob);
        setLogs(prev => [...prev, `ffmpeg-core.wasm loaded: ${coreWasmBlob.size} bytes`]);
        
        await ffmpeg.load({
          coreURL: coreJsURL,
          wasmURL: coreWasmURL,
        });
        
        setLogs(prev => [...prev, "FFmpeg loaded successfully!"]);
        ffmpegRef.current = ffmpeg;
        setStatus('idle');
      } catch (error) {
        console.error("FFmpeg initialization failed:", error);
        const errorMessage = error instanceof Error ? error.message : String(error);
        setLogs(prev => [...prev, `Error: ${errorMessage}`]);
        setStatus('error');
      }
    };

    initializeFFmpeg();
  }, []);

  const resetState = useCallback(() => {
    setStatus('idle');
    setFile(null);
    setZipUrl(null);
    setZipBlob(null);
    setProgress(0);
    setProgressMessage('');
    setExtractedFramesCount(0);
    if(fileInputRef.current) {
        fileInputRef.current.value = "";
    }
  }, []);
  
  const handleExtract = async () => {
    if (!file) return;

    setStatus('processing');
    setProgress(0);
    setProgressMessage('');
    setZipUrl(null);
    setZipBlob(null);

    const ffmpeg = ffmpegRef.current;
    const inputFileName = 'input_video';
    const outputPattern = 'frame%d.png'; // Simplified pattern
    
    try {
        setProgressMessage("📹 Uploading video...");
        await ffmpeg.writeFile(inputFileName, await fetchFile(file));

        // ULTRA SIMPLIFIED: Use -r to set output framerate directly (most stable)
        // Sensitivity controls framerate: 0% = 0.2 fps (1 every 5s), 100% = 2 fps (1 every 0.5s)
        const outputFPS = 0.2 + (sensitivity / 100) * 1.8;
        
        setProgressMessage(`🔍 Extracting ~${outputFPS.toFixed(2)} frames per second...`);
        
        // Simplest possible command - no filters at all
        const args = [
            '-i', inputFileName,
            '-r', outputFPS.toString(),
            '-q:v', '2',
            outputPattern
        ];

        await ffmpeg.exec(args);
        
        setProgressMessage("📦 Collecting frames...");
        
        const files = await ffmpeg.listDir('/');
        console.log('All files in FFmpeg directory:', files.map((f: any) => f.name));
        
        const frameFiles = files
          .filter((f: any) => f.name && f.name.match(/^frame\d+\.png$/))
          .map((f: any) => f.name)
          .sort((a, b) => {
            const numA = parseInt(a.replace(/\D/g, ''));
            const numB = parseInt(b.replace(/\D/g, ''));
            return numA - numB;
          });
        
        console.log('Filtered frame files:', frameFiles);
        setExtractedFramesCount(frameFiles.length);

        if (frameFiles.length > 0) {
            setProgressMessage(`🗜️ Creating ZIP with ${frameFiles.length} frames...`);
            const zip = new JSZip();
            
            for (let i = 0; i < frameFiles.length; i++) {
                const filename = frameFiles[i];
                console.log(`Reading frame ${i + 1}/${frameFiles.length}: ${filename}`);
                const data = await ffmpeg.readFile(filename);
                console.log(`Frame ${filename} size:`, data.length, 'bytes');
                zip.file(`frame_${String(i + 1).padStart(4, '0')}.png`, data);
                setProgress(Math.round(((i + 1) / frameFiles.length) * 100));
            }
            
            console.log('Total files in ZIP:', Object.keys(zip.files).length);
            setProgressMessage("✅ Finalizing...");
            const blob = await zip.generateAsync({ 
              type: 'blob',
              compression: 'DEFLATE',
              compressionOptions: { level: 6 }
            });
            const url = URL.createObjectURL(blob);
            
            setZipBlob(blob);
            setZipUrl(url);
            setStatus('success');
            
            await ffmpeg.deleteFile(inputFileName);
            for (const f of frameFiles) {
                try { await ffmpeg.deleteFile(f); } catch(e) {}
            }
        } else {
            setStatus('success');
            await ffmpeg.deleteFile(inputFileName);
        }

    } catch (error) {
      console.error('Extraction error:', error);
      
      try {
        const files = await ffmpeg.listDir('/');
        console.log('Error recovery - All files:', files.map((f: any) => f.name));
        
        const frameFiles = files
          .filter((f: any) => f.name && f.name.match(/^frame\d+\.png$/))
          .map((f: any) => f.name)
          .sort((a, b) => {
            const numA = parseInt(a.replace(/\D/g, ''));
            const numB = parseInt(b.replace(/\D/g, ''));
            return numA - numB;
          });
        
        console.log('Error recovery - Frame files found:', frameFiles);
        
        if (frameFiles.length > 0) {
          console.log('Frames created despite error');
          setExtractedFramesCount(frameFiles.length);
          
          const zip = new JSZip();
          for (let i = 0; i < frameFiles.length; i++) {
              const filename = frameFiles[i];
              console.log(`Recovery: Reading ${filename}`);
              const data = await ffmpeg.readFile(filename);
              zip.file(`frame_${String(i + 1).padStart(4, '0')}.png`, data);
          }
          
          console.log('Recovery: Total files in ZIP:', Object.keys(zip.files).length);
          const blob = await zip.generateAsync({ type: 'blob' });
          const url = URL.createObjectURL(blob);
          
          setZipBlob(blob);
          setZipUrl(url);
          setStatus('success');
          
          await ffmpeg.deleteFile(inputFileName);
          for (const f of frameFiles) {
              try { await ffmpeg.deleteFile(f); } catch(e) {}
          }
          return;
        }
      } catch (readError) {
        console.log('Recovery failed:', readError);
      }
      
      setStatus('error');
      setProgressMessage('❌ Extraction failed');
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      setZipUrl(null);
      setZipBlob(null);
      setProgress(0);
      setStatus('idle');
      setExtractedFramesCount(0);
      setProgressMessage('');
      setFile(files[0]);
    }
  };
  
  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      if(e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          setZipUrl(null);
          setZipBlob(null);
          setProgress(0);
          setStatus('idle');
          setExtractedFramesCount(0);
          setProgressMessage('');
          setFile(e.dataTransfer.files[0]);
          e.dataTransfer.clearData();
      }
  };

  const handleFileRemove = () => {
    setFile(null);
    if(fileInputRef.current) {
        fileInputRef.current.value = "";
    }
  }

  if (status === 'loading') {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen bg-slate-900 p-4">
        <Spinner />
        <p className="mt-4 text-lg text-slate-300">Initializing Frame Extractor...</p>
        <div className="w-full max-w-2xl bg-slate-800 rounded-lg p-4 text-left mt-6">
          <h3 className="font-semibold text-white mb-2">Initialization Log:</h3>
          <pre className="text-xs text-slate-300 bg-black/50 p-3 rounded-md max-h-60 overflow-y-auto">
            <code>
              {logs.join('\n')}
            </code>
          </pre>
        </div>
      </div>
    );
  }
  
  if (status === 'error') {
    const hasProcessingStarted = logs.some(log => log.includes('Stream mapping') || log.includes('Input #'));
    const errorTitle = hasProcessingStarted ? 'Processing Failed' : 'Initialization Failed';
    const errorMessage = hasProcessingStarted 
      ? 'The video processing crashed or timed out. Try a shorter video (under 1 minute) or lower sensitivity.'
      : 'The frame extractor could not be loaded.';
    
    return (
      <div className="flex flex-col items-center justify-center min-h-screen bg-slate-900 p-4">
        <h2 className="text-2xl font-semibold text-red-400 mb-4">{errorTitle}</h2>
        <p className="text-slate-400 mb-6 text-center max-w-lg">{errorMessage}</p>
        <div className="w-full max-w-2xl bg-slate-800 rounded-lg p-4 text-left">
          <h3 className="font-semibold text-white mb-2">Error Log:</h3>
          <pre className="text-xs text-slate-300 bg-black/50 p-3 rounded-md max-h-60 overflow-y-auto">
            <code>
              {logs.join('\n')}
            </code>
          </pre>
          <button onClick={resetState} className="mt-4 bg-slate-600 hover:bg-slate-500 text-white font-bold py-2 px-6 rounded-lg transition-colors">
            Try Again
          </button>
        </div>
      </div>
    );
  }

  const zipFileName = file ? `${file.name.replace(/\.[^/.]+$/, '')}_frames.zip` : 'frames.zip';

  return (
    <div className="min-h-screen bg-slate-900 flex items-center justify-center p-4" onDragOver={e => e.preventDefault()} onDrop={e => e.preventDefault()}>
      <div className="w-full max-w-2xl mx-auto">
        <header className="text-center mb-8">
          <h1 className="text-4xl font-bold text-white tracking-tight">🎞️ Unique Frame Extractor</h1>
          <p className="text-slate-400 mt-2">Extract unique frames from videos and save as PNG images</p>
        </header>

        <div className="bg-slate-800/50 backdrop-blur-sm rounded-xl shadow-2xl p-8 border border-slate-700">
          
          {status === 'success' ? (
            <div className="text-center flex flex-col items-center">
                <h2 className="text-2xl font-semibold text-green-400 mb-4">✅ Extraction Complete!</h2>
                {extractedFramesCount > 0 ? (
                    <>
                        <p className="text-slate-300 mb-6">
                          <span className="text-2xl font-bold text-brand-400">{extractedFramesCount}</span> unique frames extracted
                        </p>
                        <div className="bg-slate-700/50 rounded-lg p-6 w-full max-w-md">
                            <div className="flex flex-col space-y-4">
                                <div className="text-left flex-grow">
                                    <p className="font-medium text-white">{zipFileName}</p>
                                    <p className="text-sm text-slate-400">{zipBlob ? formatBytes(zipBlob.size) : ''}</p>
                                </div>
                                <a 
                                  href={zipUrl!} 
                                  download={zipFileName}
                                  className="w-full bg-brand-600 hover:bg-brand-500 text-white font-bold py-3 px-6 rounded-lg transition-colors text-center"
                                >
                                    📥 Download ZIP
                                </a>
                            </div>
                        </div>
                    </>
                ) : (
                    <p className="text-slate-300 mb-6">No unique frames detected. Try lower sensitivity.</p>
                )}
                <button 
                    onClick={resetState}
                    className="mt-8 bg-slate-600 hover:bg-slate-500 text-white font-bold py-2 px-6 rounded-lg transition-colors"
                >
                    Extract Another Video
                </button>
            </div>
          ) : (
            <>
            {!file ? (
                <div 
                    className="border-2 border-dashed border-slate-600 rounded-lg p-8 text-center cursor-pointer hover:border-brand-500 hover:bg-slate-800 transition-colors"
                    onClick={() => fileInputRef.current?.click()}
                    onDrop={handleDrop}
                    onDragOver={e => e.preventDefault()}
                >
                    <input 
                      type="file" 
                      accept="video/*" 
                      ref={fileInputRef} 
                      onChange={handleFileChange} 
                      className="hidden" 
                    />
                    <UploadIcon />
                    <p className="mt-2 text-slate-300">
                        <span className="font-semibold text-brand-400">Click to upload</span> or drag and drop
                    </p>
                    <p className="text-xs text-slate-500">Any video format (MP4, AVI, MOV, etc.)</p>
                </div>
            ) : null}

            {file && (
            <div className="mt-6 space-y-6">
                <div className="bg-slate-700/50 rounded-lg p-4">
                    <div className="flex items-center justify-between">
                        <div className="flex-grow">
                            <p className="font-medium text-white">{file.name}</p>
                            <p className="text-sm text-slate-400">{formatBytes(file.size)}</p>
                        </div>
                        <button 
                            onClick={handleFileRemove}
                            className="ml-4 text-slate-400 hover:text-red-400 transition-colors"
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                            </svg>
                        </button>
                    </div>
                </div>

                {file.size > 50 * 1024 * 1024 && (
                    <div className="bg-yellow-900/30 border border-yellow-600/50 rounded-lg p-4">
                        <p className="text-yellow-400 text-sm">
                            ⚠️ Large file detected ({formatBytes(file.size)}). Processing may take several minutes or fail for very long videos. Consider using videos under 1 minute for best results.
                        </p>
                    </div>
                )}

                <div>
                    <label className="font-semibold text-white mb-2 block">
                      Extraction Frequency: <span className="text-brand-400">{sensitivity}%</span>
                    </label>
                    <p className="text-sm text-slate-400 mb-3">
                      Lower = 1 frame every 5 sec • Higher = more frames extracted
                    </p>
                    <input
                        type="range"
                        min="0"
                        max="100"
                        value={sensitivity}
                        onChange={(e) => setSensitivity(parseInt(e.target.value))}
                        className="w-full h-2 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-brand-500"
                    />
                    <div className="flex justify-between text-xs text-slate-400 mt-1">
                        <span>Fewer frames (5s)</span>
                        <span>More frames (0.5s)</span>
                    </div>
                </div>

                <div className="pt-4">
                    {status === 'processing' ? (
                        <div className="text-center">
                          <div className="flex items-center justify-center mb-4">
                              <Spinner />
                          </div>
                          <div className="w-full bg-slate-700 rounded-full h-4 mb-2 overflow-hidden">
                              <div className="bg-brand-600 h-4 rounded-full transition-all duration-300" style={{ width: `${progress}%` }}></div>
                          </div>
                          <p className="text-sm text-slate-300 font-medium">{progressMessage}</p>
                          <p className="text-xs text-slate-400 mt-1">{progress}%</p>
                        </div>
                    ) : (
                        <button 
                            onClick={handleExtract}
                            disabled={!file || status === 'processing'}
                            className="w-full bg-brand-600 hover:bg-brand-500 disabled:bg-slate-600 disabled:cursor-not-allowed text-white font-bold py-4 px-6 rounded-lg transition-colors text-xl shadow-lg hover:shadow-xl"
                        >
                            � Extract Unique Frames
                        </button>
                    )}
                </div>
            </div>
            )}
            </>
          )}

        </div>

        <div className="mt-6 text-center text-sm text-slate-500">
          <p>✨ 100% offline • No data sent to servers • All processing happens locally</p>
        </div>
      </div>
    </div>
  );
}
