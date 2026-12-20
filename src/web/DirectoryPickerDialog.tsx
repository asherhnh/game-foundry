import { useEffect, useRef, useState } from "react";
import { ArrowUp, Check, ChevronRight, CircleAlert, Folder, FolderOpen, HardDrive, Loader2, Plus, RefreshCw, X } from "lucide-react";

export type DirectoryListing = {
  current: string;
  parent: string | null;
  roots: Array<{ name: string; path: string }>;
  directories: Array<{ name: string; path: string }>;
  truncated: boolean;
};

type ApiClient = <T>(path: string, init?: RequestInit) => Promise<T>;

type Props = {
  initialPath: string;
  api: ApiClient;
  onSelect: (path: string) => void;
  onCancel: () => void;
};

export function DirectoryPickerDialog({ initialPath, api, onSelect, onCancel }: Props) {
  const [listing, setListing] = useState<DirectoryListing | null>(null);
  const [pathDraft, setPathDraft] = useState(initialPath ?? "");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [newFolderName, setNewFolderName] = useState("");
  const [creating, setCreating] = useState(false);
  const dialogRef = useRef<HTMLElement | null>(null);
  const loadSeqRef = useRef(0);

  async function load(pathValue: string, strict: boolean) {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const result = await api<{ listing: DirectoryListing }>("/api/system/directories/list", {
        method: "POST",
        body: JSON.stringify({ path: pathValue, strict })
      });
      if (seq !== loadSeqRef.current) return;
      setListing(result.listing);
      setPathDraft(result.listing.current);
    } catch (loadError) {
      if (seq !== loadSeqRef.current) return;
      setError(loadError instanceof Error ? loadError.message : String(loadError));
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }

  useEffect(() => {
    dialogRef.current?.focus();
    void load(initialPath, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onCancel]);

  function goTo(address: string) {
    const trimmed = address.trim();
    if (!trimmed) {
      setError("请输入要打开的文件夹路径。");
      return;
    }
    void load(trimmed, true);
  }

  async function createFolder() {
    if (!listing || creating || !newFolderName.trim()) return;
    setCreating(true);
    setError(null);
    setNotice(null);
    try {
      const result = await api<{ listing: DirectoryListing }>("/api/system/directories/create", {
        method: "POST",
        body: JSON.stringify({ parent: listing.current, name: newFolderName })
      });
      loadSeqRef.current += 1;
      setLoading(false);
      setListing(result.listing);
      setPathDraft(result.listing.current);
      setNotice(`已新建并进入：${newFolderName.trim()}`);
      setNewFolderName("");
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : String(createError));
    } finally {
      setCreating(false);
    }
  }

  return (
    <div
      className="dir-picker-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !creating) onCancel();
      }}
    >
      <section ref={dialogRef} tabIndex={-1} className="dir-picker-dialog" role="dialog" aria-modal="true" aria-label="选择项目文件夹">
        <header className="dir-picker-head">
          <div>
            <small>CHOOSE FOLDER</small>
            <h3>选择项目文件夹</h3>
            <p>只浏览本机文件夹，不会读取文件内容；选中的文件夹会作为当前项目的工作目录。</p>
          </div>
          <button type="button" className="dir-picker-close" aria-label="关闭目录选择" disabled={creating} onClick={onCancel}><X size={18} /></button>
        </header>

        <div className="dir-picker-address">
          <button type="button" disabled={!listing?.parent || loading} onClick={() => listing?.parent && void load(listing.parent, true)}><ArrowUp size={14} />上一级</button>
          <input
            aria-label="文件夹路径"
            value={pathDraft}
            onChange={(event) => setPathDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                goTo(pathDraft);
              }
            }}
            placeholder="输入或粘贴绝对路径，例如 D:\Projects\MyGame"
          />
          <button type="button" disabled={loading} onClick={() => goTo(pathDraft)}>前往</button>
          <button type="button" aria-label="刷新当前文件夹" disabled={loading || !listing} onClick={() => listing && void load(listing.current, true)}><RefreshCw size={14} /></button>
        </div>

        <div className="dir-picker-roots" role="group" aria-label="磁盘">
          {(listing?.roots ?? []).map((root) => (
            <button
              key={root.path}
              type="button"
              className={listing && listing.current.toLowerCase().startsWith(root.path.toLowerCase()) ? "active" : ""}
              onClick={() => void load(root.path, true)}
            >
              <HardDrive size={13} />{root.name}
            </button>
          ))}
        </div>

        <div className="dir-picker-body">
          {loading && !listing && <div className="dir-picker-state"><Loader2 className="dir-picker-spin" size={18} />正在读取文件夹…</div>}
          {loading && listing && <div className="dir-picker-loading"><Loader2 className="dir-picker-spin" size={13} />正在打开…</div>}
          {listing && (
            <div className="dir-picker-list">
              {listing.directories.length === 0 ? (
                <div className="dir-picker-empty">
                  <FolderOpen size={22} />
                  <span>这个文件夹里没有子文件夹</span>
                  <small>可以直接选择当前文件夹，或在下方新建一个。</small>
                </div>
              ) : listing.directories.map((directory) => (
                <button key={directory.path} type="button" className="dir-picker-row" title={directory.path} onClick={() => void load(directory.path, true)}>
                  <Folder size={15} />
                  <span>{directory.name}</span>
                  <ChevronRight size={14} />
                </button>
              ))}
              {listing.truncated && <p className="dir-picker-truncated">子文件夹过多，只显示前 500 个；可粘贴更具体的路径前往。</p>}
            </div>
          )}
        </div>

        {error && <div className="dir-picker-error" role="alert"><CircleAlert size={14} /><span>{error}</span></div>}
        {notice && <div className="dir-picker-notice"><Check size={14} /><span>{notice}</span></div>}

        <div className="dir-picker-create">
          <input
            aria-label="新文件夹名称"
            maxLength={80}
            value={newFolderName}
            disabled={!listing || creating}
            onChange={(event) => setNewFolderName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void createFolder();
              }
            }}
            placeholder="在当前文件夹中新建文件夹…"
          />
          <button type="button" disabled={!listing || creating || !newFolderName.trim()} onClick={() => void createFolder()}><Plus size={14} />{creating ? "创建中…" : "新建文件夹"}</button>
        </div>

        <footer className="dir-picker-foot">
          <div className="dir-picker-current">
            <small>将选择</small>
            <code title={listing?.current}>{listing?.current ?? "—"}</code>
          </div>
          <div className="dir-picker-actions">
            <button type="button" className="dir-picker-cancel" disabled={creating} onClick={onCancel}>取消</button>
            <button type="button" className="dir-picker-confirm" disabled={!listing || loading || creating} onClick={() => listing && onSelect(listing.current)}><Check size={14} />选择当前文件夹</button>
          </div>
        </footer>
      </section>
    </div>
  );
}
