import { useRef, useState } from 'react';
import { useDeleteFile, useFiles, downloadFile, fetchFileContent, useUpdateFile, useUploadFiles } from '../api/hooks';
import type { Artifact } from '../api/types';
import { Badge, Button, EmptyState, Modal, Spinner, Textarea, cn, formatBytes, timeAgo } from './ui';
import { IconDownload, IconEdit, IconFile, IconTrash, IconUpload } from './icons';

export function FilesTab({ projectId }: { projectId: string }) {
  const { data: files, isLoading } = useFiles(projectId);
  const upload = useUploadFiles(projectId);
  const deleteFile = useDeleteFile(projectId);
  const updateFile = useUpdateFile(projectId);
  const fileInput = useRef<HTMLInputElement>(null);
  const [viewer, setViewer] = useState<{ file: Artifact; content: string } | null>(null);

  async function openViewer(f: Artifact) {
    try {
      const content = await fetchFileContent(f.id, projectId);
      setViewer({ file: f, content });
    } catch (e: any) {
      alert(e?.message ?? 'Cannot open this file in the editor.');
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 border-b border-zinc-800 px-4 py-2.5">
        <Button size="sm" variant="secondary" onClick={() => fileInput.current?.click()} disabled={upload.isPending}>
          {upload.isPending ? <Spinner /> : <IconUpload size={13} />} Upload files
        </Button>
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            upload.mutate(e.target.files);
            e.target.value = '';
          }}
        />
        <span className="text-xs text-zinc-500">Max 10 MB per file · agents can also create files via tools</span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {isLoading ? (
          <Spinner className="mx-auto mt-8 h-5 w-5 text-zinc-600" />
        ) : !files?.length ? (
          <EmptyState title="Workspace is empty" subtitle="Upload documents or ask an agent to produce output with its write_file tool." />
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-zinc-800 text-left text-xs uppercase tracking-wide text-zinc-500">
                <th className="py-2 font-medium">Name</th>
                <th className="py-2 font-medium">Size</th>
                <th className="py-2 font-medium">Source</th>
                <th className="py-2 font-medium">Modified</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {files.map((f) => (
                <tr key={f.id} className="group border-b border-zinc-800/50 hover:bg-surface-hover/50">
                  <td className="max-w-[280px] truncate py-2 font-medium text-zinc-200">
                      <span className="mr-1.5 inline-flex align-middle text-zinc-500"><IconFile size={13} /></span>{f.path}
                    </td>
                  <td className="py-2 text-xs text-zinc-400">{formatBytes(f.size)}</td>
                  <td className="py-2">
                    <Badge tone={f.source === 'upload' ? 'zinc' : f.source === 'agent' ? 'indigo' : 'amber'}>{f.source}</Badge>
                  </td>
                  <td className="py-2 text-xs text-zinc-500">{timeAgo(f.updatedAt ?? f.createdAt)}</td>
                  <td className="py-2">
                    <div className="flex justify-end gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                      <Button size="sm" variant="ghost" onClick={() => openViewer(f)}>
                        <IconEdit size={12} /> Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        title="Download"
                        onClick={() => downloadFile(f, projectId).catch(() => alert('Download failed.'))}
                      >
                        <IconDownload size={12} />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-red-400 hover:bg-red-500/10"
                        onClick={() => confirm(`Delete ${f.path}?`) && deleteFile.mutate(f.id)}
                      >
                        Delete
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <Modal open={Boolean(viewer)} onClose={() => setViewer(null)} title={`Edit — ${viewer?.file.path}`} wide>
        {viewer && (
          <div className="space-y-3">
            <Textarea
              rows={16}
              value={viewer.content}
              onChange={(e) => setViewer({ ...viewer, content: e.target.value })}
              className="font-mono text-xs"
            />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setViewer(null)}>Cancel</Button>
              <Button
                onClick={async () => {
                  await updateFile.mutateAsync({
                    id: viewer.file.id,
                    projectId,
                    content: viewer.content,
                  });
                  setViewer(null);
                }}
              >
                Save
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
