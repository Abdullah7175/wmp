"use client";

import { useEffect, useMemo, useState } from "react";
import { GitMerge, X, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import SearchableSelect from "@/components/ui/searchable-select";
import { useToast } from "@/hooks/use-toast";

const labelFor = (f) => {
    const subject = (f.subject || "").trim();
    const short = subject.length > 70 ? `${subject.slice(0, 70)}…` : subject;
    return short ? `${f.file_number} — ${short}` : f.file_number;
};

export default function MergeFilesPage() {
    const { toast } = useToast();
    const [files, setFiles] = useState([]);
    const [loading, setLoading] = useState(true);
    const [parentId, setParentId] = useState("");
    const [childIds, setChildIds] = useState([]);
    const [childPick, setChildPick] = useState("");
    const [confirmOpen, setConfirmOpen] = useState(false);
    const [merging, setMerging] = useState(false);

    const loadFiles = async () => {
        setLoading(true);
        try {
            const res = await fetch("/api/efiling/merge-files");
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || "Failed to load files");
            setFiles(Array.isArray(data.files) ? data.files : []);
        } catch (e) {
            toast({ title: "Error", description: e.message, variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        loadFiles();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const fileById = useMemo(
        () => new Map(files.map((f) => [String(f.id), f])),
        [files]
    );

    // A file picked on one side disappears from the other dropdown
    const parentOptions = useMemo(
        () => files.filter((f) => !childIds.includes(String(f.id))),
        [files, childIds]
    );
    const childOptions = useMemo(
        () =>
            files.filter(
                (f) => String(f.id) !== parentId && !childIds.includes(String(f.id))
            ),
        [files, parentId, childIds]
    );

    const parentFile = fileById.get(parentId);
    const canMerge = Boolean(parentId) && childIds.length > 0 && !merging;

    const addChild = (value) => {
        if (!value) return;
        setChildIds((prev) => (prev.includes(value) ? prev : [...prev, value]));
        setChildPick(""); // reset so the next pick registers as a change
    };

    const removeChild = (id) => setChildIds((prev) => prev.filter((c) => c !== id));

    const handleMerge = async () => {
        setMerging(true);
        try {
            const res = await fetch("/api/efiling/merge-files", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    parent_file_id: Number(parentId),
                    child_file_ids: childIds.map(Number),
                }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || "Failed to merge files");

            toast({
                title: "Files merged",
                description: `${childIds.length} file(s) merged into ${parentFile?.file_number || "the parent file"}.`,
            });
            setParentId("");
            setChildIds([]);
            setConfirmOpen(false);
            await loadFiles(); // merged files drop out of both dropdowns
        } catch (e) {
            setConfirmOpen(false);
            toast({ title: "Merge failed", description: e.message, variant: "destructive" });
            await loadFiles(); // selection may be stale (e.g. someone else merged first)
        } finally {
            setMerging(false);
        }
    };

    return (
        <div className="container mx-auto px-4 py-6 max-w-3xl">
            <div className="mb-6">
                <h1 className="text-2xl font-bold flex items-center gap-2">
                    <GitMerge className="w-6 h-6" />
                    Merge Files
                </h1>
                <p className="text-sm text-gray-600 mt-1">
                    Select a parent file and one or more child files. Once merged, opening the
                    parent file shows its own content followed by the content of every child file.
                </p>
            </div>

            <Card>
                <CardHeader>
                    <CardTitle className="text-lg">Select files</CardTitle>
                </CardHeader>
                <CardContent className="space-y-6">
                    {loading ? (
                        <div className="flex items-center gap-2 text-gray-500">
                            <Loader2 className="w-4 h-4 animate-spin" /> Loading files...
                        </div>
                    ) : (
                        <>
                            <div className="space-y-2">
                                <Label>Parent file</Label>
                                <SearchableSelect
                                    options={parentOptions}
                                    value={parentId}
                                    onValueChange={setParentId}
                                    placeholder="Search by file number or subject..."
                                    emptyText="No files found"
                                    getValue={(f) => String(f.id)}
                                    getLabel={labelFor}
                                    getSearchText={(f) => `${f.file_number} ${f.subject || ""}`}
                                />
                            </div>

                            <div className="space-y-2">
                                <Label>Child files</Label>
                                <SearchableSelect
                                    options={childOptions}
                                    value={childPick}
                                    onValueChange={addChild}
                                    placeholder="Search and add a child file..."
                                    emptyText="No files found"
                                    getValue={(f) => String(f.id)}
                                    getLabel={labelFor}
                                    getSearchText={(f) => `${f.file_number} ${f.subject || ""}`}
                                />
                                {childIds.length > 0 && (
                                    <div className="flex flex-wrap gap-2 pt-2">
                                        {childIds.map((id) => {
                                            const f = fileById.get(id);
                                            return (
                                                <Badge
                                                    key={id}
                                                    variant="secondary"
                                                    className="flex items-center gap-1 pr-1"
                                                >
                                                    <span>{f?.file_number || id}</span>
                                                    <button
                                                        type="button"
                                                        onClick={() => removeChild(id)}
                                                        className="rounded-full p-0.5 hover:bg-gray-300"
                                                        aria-label={`Remove ${f?.file_number || id}`}
                                                    >
                                                        <X className="w-3 h-3" />
                                                    </button>
                                                </Badge>
                                            );
                                        })}
                                    </div>
                                )}
                                <p className="text-xs text-gray-500">
                                    Files that are already merged (as parent or child) are not listed.
                                </p>
                            </div>

                            <div className="flex justify-end pt-2 border-t">
                                <Button
                                    onClick={() => setConfirmOpen(true)}
                                    disabled={!canMerge}
                                    className="bg-blue-600 hover:bg-blue-700"
                                >
                                    <GitMerge className="w-4 h-4 mr-2" />
                                    Merge Files
                                </Button>
                            </div>
                        </>
                    )}
                </CardContent>
            </Card>

            <Dialog open={confirmOpen} onOpenChange={(open) => !merging && setConfirmOpen(open)}>
                <DialogContent className="max-w-md">
                    <DialogHeader>
                        <DialogTitle>Confirm merge</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-3 text-sm min-w-0">
                        <p>
                            <span className="font-semibold">Parent:</span>{" "}
                            {parentFile?.file_number}
                        </p>
                        <div>
                            <span className="font-semibold">
                                Child files ({childIds.length}):
                            </span>
                            <ul className="list-disc ml-5 mt-1">
                                {childIds.map((id) => (
                                    <li key={id}>{fileById.get(id)?.file_number || id}</li>
                                ))}
                            </ul>
                        </div>
                        <p className="text-amber-700 bg-amber-50 border border-amber-200 rounded p-2">
                            This cannot be undone from this screen. Merged files will no longer
                            be available for merging again.
                        </p>
                    </div>
                    <DialogFooter>
                        <Button
                            variant="outline"
                            onClick={() => setConfirmOpen(false)}
                            disabled={merging}
                        >
                            Cancel
                        </Button>
                        <Button
                            onClick={handleMerge}
                            disabled={merging}
                            className="bg-blue-600 hover:bg-blue-700"
                        >
                            {merging ? "Merging..." : "Confirm Merge"}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
