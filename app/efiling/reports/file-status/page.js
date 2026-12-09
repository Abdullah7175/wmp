"use client";

import { useState, useEffect, useMemo } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { Download, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';

const PAGE_SIZE_OPTIONS = [10, 50, 70, 100];

export default function FileStatusReport() {
    const { toast } = useToast();
    const [loading, setLoading] = useState(true);
    const [files, setFiles] = useState([]);
    const [currentPage, setCurrentPage] = useState(1);
    const [itemsPerPage, setItemsPerPage] = useState(10);

    useEffect(() => {
        loadFiles();
    }, []);

    const loadFiles = async () => {
        try {
            setLoading(true);
            const response = await fetch('/api/efiling/files');
            if (!response.ok) {
                const errorData = await response.json().catch(() => ({}));
                throw new Error(errorData.error || 'Failed to load files');
            }
            const data = await response.json();
            const list = Array.isArray(data) ? data : (Array.isArray(data?.files) ? data.files : []);
            setFiles(list);
        } catch (error) {
            console.error('Error loading files:', error);
            toast({
                title: "Error",
                description: error.message || "Failed to load files",
                variant: "destructive"
            });
        } finally {
            setLoading(false);
        }
    };

    const getEstimatedCost = (file) => {
        const raw = file.costing ?? file.proposed_estimated_cost ?? 0;
        const num = parseFloat(raw);
        return Number.isNaN(num) ? 0 : num;
    };

    const getStatusText = (file) => file.status_name || file.status_code || file.status || 'Unknown';

    const getCreatedByText = (file) => file.creator_user_name || file.created_by_name || '-';

    const getCreatedAtText = (file) =>
        file.created_at ? new Date(file.created_at).toLocaleString() : '-';

    const getAssignedToText = (file) =>
        file.current_assignee_user_name || file.assigned_to_name || 'Unassigned';

    const totalPages = Math.max(1, Math.ceil(files.length / itemsPerPage));

    useEffect(() => {
        if (currentPage > totalPages) {
            setCurrentPage(totalPages);
        }
    }, [currentPage, totalPages]);

    const paginatedFiles = useMemo(() => {
        const startIndex = (currentPage - 1) * itemsPerPage;
        return files.slice(startIndex, startIndex + itemsPerPage);
    }, [files, currentPage, itemsPerPage]);

    const handlePageSizeChange = (value) => {
        setItemsPerPage(Number(value));
        setCurrentPage(1);
    };

    const escapeXml = (val) =>
        String(val ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&apos;');

    const exportToExcel = () => {
        const headers = [
            'File Number',
            'Subject',
            'Estimated Cost',
            'Status',
            'Created By',
            'Created At',
            'Currently Assigned To'
        ];

        const rowsXml = files.map((file) => {
            const cells = [
                file.file_number || '-',
                file.subject || '-',
                getEstimatedCost(file),
                getStatusText(file),
                getCreatedByText(file),
                getCreatedAtText(file),
                getAssignedToText(file)
            ];

            return `<Row>${cells
                .map((cell, idx) => {
                    const type = idx === 2 ? 'Number' : 'String';
                    return `<Cell><Data ss:Type="${type}">${escapeXml(cell)}</Data></Cell>`;
                })
                .join('')}</Row>`;
        }).join('');

        const headerRowXml = `<Row>${headers
            .map((h) => `<Cell><Data ss:Type="String">${escapeXml(h)}</Data></Cell>`)
            .join('')}</Row>`;

        const worksheetXml = `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
  <Worksheet ss:Name="Files">
    <Table>
      ${headerRowXml}
      ${rowsXml}
    </Table>
  </Worksheet>
</Workbook>`;

        const blob = new Blob([worksheetXml], { type: 'application/vnd.ms-excel;charset=utf-8;' });
        const url = window.URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `efiling_files_${new Date().toISOString().split('T')[0]}.xls`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        window.URL.revokeObjectURL(url);

        toast({
            title: "Exported",
            description: "Excel file downloaded successfully."
        });
    };

    const startItem = files.length === 0 ? 0 : (currentPage - 1) * itemsPerPage + 1;
    const endItem = Math.min(currentPage * itemsPerPage, files.length);

    return (
        <div className="container mx-auto px-4 py-6">
            <div className="flex justify-between items-center mb-6">
                <div>
                    <h1 className="text-3xl font-bold text-gray-900">File Status Report</h1>
                    <p className="text-gray-600">Track the status and progress of all e-filing files</p>
                </div>
            </div>
            <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0">
                    <CardTitle>Files ({files.length})</CardTitle>
                    <Button onClick={exportToExcel} disabled={files.length === 0} className="flex items-center gap-2">
                        <Download className="w-4 h-4" />
                        Export Excel
                    </Button>
                </CardHeader>
                <CardContent>
                    {loading ? (
                        <div className="py-8 text-center text-sm text-gray-500">Loading files...</div>
                    ) : files.length === 0 ? (
                        <div className="py-8 text-center text-sm text-gray-500">No files found.</div>
                    ) : (
                        <>
                            <div className="overflow-x-auto">
                                <Table>
                                    <TableHeader>
                                        <TableRow>
                                            <TableHead>File Number</TableHead>
                                            <TableHead>Subject</TableHead>
                                            <TableHead>Estimated Cost</TableHead>
                                            <TableHead>Status</TableHead>
                                            <TableHead>Created By</TableHead>
                                            <TableHead>Created At</TableHead>
                                            <TableHead>Currently Assigned To</TableHead>
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {paginatedFiles.map((file) => (
                                            <TableRow key={file.id}>
                                                <TableCell className="font-medium">{file.file_number || '-'}</TableCell>
                                                <TableCell>{file.subject || '-'}</TableCell>
                                                <TableCell>Rs. {getEstimatedCost(file).toLocaleString()}</TableCell>
                                                <TableCell>
                                                    <Badge
                                                        variant="secondary"
                                                        style={file.status_color ? { backgroundColor: file.status_color, color: '#fff' } : undefined}
                                                    >
                                                        {getStatusText(file)}
                                                    </Badge>
                                                </TableCell>
                                                <TableCell>{getCreatedByText(file)}</TableCell>
                                                <TableCell>{getCreatedAtText(file)}</TableCell>
                                                <TableCell>{getAssignedToText(file)}</TableCell>
                                            </TableRow>
                                        ))}
                                    </TableBody>
                                </Table>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-4 mt-4 pt-4 border-t">
                                <div className="flex items-center gap-3 text-sm text-gray-600">
                                    <span>
                                        Showing {startItem}–{endItem} of {files.length}
                                    </span>
                                    <div className="flex items-center gap-2">
                                        <span>Rows per page:</span>
                                        <Select value={String(itemsPerPage)} onValueChange={handlePageSizeChange}>
                                            <SelectTrigger className="w-24">
                                                <SelectValue />
                                            </SelectTrigger>
                                            <SelectContent>
                                                {PAGE_SIZE_OPTIONS.map((size) => (
                                                    <SelectItem key={size} value={String(size)}>
                                                        {size}
                                                    </SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                    </div>
                                </div>

                                <div className="flex items-center gap-2">
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        onClick={() => setCurrentPage(1)}
                                        disabled={currentPage === 1}
                                    >
                                        <ChevronsLeft className="w-4 h-4 mr-1" />
                                        First
                                    </Button>
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                                        disabled={currentPage === 1}
                                    >
                                        <ChevronLeft className="w-4 h-4 mr-1" />
                                        Previous
                                    </Button>
                                    <span className="text-sm font-medium px-2">
                                        Page {currentPage} of {totalPages}
                                    </span>
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                                        disabled={currentPage >= totalPages}
                                    >
                                        Next
                                        <ChevronRight className="w-4 h-4 ml-1" />
                                    </Button>
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        onClick={() => setCurrentPage(totalPages)}
                                        disabled={currentPage >= totalPages}
                                    >
                                        Last
                                        <ChevronsRight className="w-4 h-4 ml-1" />
                                    </Button>
                                </div>
                            </div>
                        </>
                    )}
                </CardContent>
            </Card>
        </div>
    );
}
