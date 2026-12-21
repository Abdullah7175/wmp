"use client";

import { useMemo, useState, useEffect } from "react";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Label } from "@/components/ui/label";
import {
    Plus,
    Search,
    FileText,
    Eye,
    Clock,
    AlertCircle,
    Calendar,
    FileEdit,
    Send,
    Lock,
    CheckCircle
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { CommentHtmlDisplay, commentHtmlToPlainText } from "@/components/CommentRichTextEditor";
import { logEfilingUserAction, EFILING_ACTIONS } from '@/lib/efilingUserActionLogger';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Pagination } from "@/components/ui/pagination";
import MarkToModal from "../components/MarkToModal";
import { OTPVerificationModal } from "@/components/OTPVerificationModal";
import { useEfilingUser } from "@/context/EfilingUserContext";
import { isExternalUser } from "@/lib/efilingRoleHelpers";

export default function FilesPage() {
    const { data: session } = useSession();
    const router = useRouter();
    const { toast } = useToast();
    const { efilingUserId, profile: userProfile, isGlobal, roleCode, loading: profileLoading } = useEfilingUser();
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [statusFilter, setStatusFilter] = useState('all');
    const [departments, setdepartments] = useState([]);

    const [tsoCommentFilter, setTsoCommentFilter] = useState('all');
    const [tsoFlagFilter, setTsoFlagFilter] = useState('all');

    const [statuses, setStatuses] = useState([]);
    const [myFiles, setMyFiles] = useState([]);
    const [assignedToMe, setAssignedToMe] = useState([]);
    const [ccFiles, setCcFiles] = useState([]);
    const isExternal = isExternalUser(roleCode);
    const isTSO = (roleCode || '').toString().toUpperCase() === 'TSO_CEO_SEC';
    // External users (ADLFA/CON) should only see "assigned" tab (marked to them)
    const [activeTab, setActiveTab] = useState(isExternal ? 'assigned' : 'mine');
    const [currentPage, setCurrentPage] = useState(1);
    const [itemsPerPage, setItemsPerPage] = useState(10);
    const [markModalFile, setMarkModalFile] = useState(null);
    const [flaggedFiles, setFlaggedFiles] = useState([])
    // New filter states
    const [fileIdFilter, setFileIdFilter] = useState('');
    const [townFilter, setTownFilter] = useState('all');
    const [zoneFilter, setZoneFilter] = useState('all');
    const [departmentFilter, setDepartmentFilter] = useState('all');
    const [divisionFilter, setDivisionFilter] = useState('all');
    const [subjectFilter, setSubjectFilter] = useState('');
    const [dateFrom, setDateFrom] = useState('');
    const [dateTo, setDateTo] = useState('');
    const [discardedFiles, setDiscardedFiles] = useState([]);
    const [discardingId, setDiscardingId] = useState(null);
    const [showDiscardOtpModal, setShowDiscardOtpModal] = useState(false);
    const [fileToDiscard, setFileToDiscard] = useState(null);


    
    // Filter options
    const [filterOptions, setFilterOptions] = useState({
        towns: [],
        zones: [],
        divisions: [],
        departments: []
    });
  
    const [closedFiles, setClosedFiles] = useState([]);
    const [closingId, setClosingId] = useState(null);
   
    
    // State for OTP Close Modal
    const [showCloseOtpModal, setShowCloseOtpModal] = useState(false);
    const [fileToClose, setFileToClose] = useState(null);

    // Add debounced states for text inputs sent to API
    const [debouncedFileId, setDebouncedFileId] = useState(fileIdFilter);
    const [debouncedSubject, setDebouncedSubject] = useState(subjectFilter);

    // Debounce fileIdFilter
    useEffect(() => {
        const handler = setTimeout(() => setDebouncedFileId(fileIdFilter), 500);
        return () => clearTimeout(handler);
    }, [fileIdFilter]);

    // Debounce subjectFilter
    useEffect(() => {
        const handler = setTimeout(() => setDebouncedSubject(subjectFilter), 500);
        return () => clearTimeout(handler);
    }, [subjectFilter]);

    // Trigger API fetch on debounced values or dropdown select changes
    useEffect(() => {
        if (efilingUserId) {
            fetchFiles();
        }
    }, [
        efilingUserId, 
        activeTab, 
        debouncedFileId, 
        townFilter, 
        zoneFilter, 
        divisionFilter, 
        departmentFilter,
        debouncedSubject, 
        dateFrom, 
        dateTo, 
        statusFilter
    ]);

    const [isStateHydrated, setIsStateHydrated] = useState(false);
    const storageKey = `efiling_files_state_${efilingUserId || 'default'}`;

    // Hydrate tab, all filters, and pagination from URL query params or sessionStorage
    useEffect(() => {
        if (typeof window === 'undefined') return;

        let saved = {};
        try {
            const raw = window.sessionStorage.getItem(storageKey);
            if (raw) saved = JSON.parse(raw) || {};
        } catch (e) {
            saved = {};
        }

        const sp = new URLSearchParams(window.location.search);
        const hasUrlParams = Array.from(sp.keys()).length > 0;

        const nextTab = sp.get('tab') || saved.activeTab;
        if (nextTab) setActiveTab(nextTab);

        const nextSearch = hasUrlParams ? (sp.get('q') ?? '') : (saved.searchTerm ?? '');
        setSearchTerm(nextSearch);

        const nextFileId = hasUrlParams ? (sp.get('file_id') ?? '') : (saved.fileIdFilter ?? '');
        setFileIdFilter(nextFileId);
        setDebouncedFileId(nextFileId);

        const nextSubject = hasUrlParams ? (sp.get('subject') ?? '') : (saved.subjectFilter ?? '');
        setSubjectFilter(nextSubject);
        setDebouncedSubject(nextSubject);

        const nextStatus = sp.get('status') || saved.statusFilter || 'all';
        setStatusFilter(nextStatus);

        const nextDept = sp.get('department') || saved.departmentFilter || 'all';
        setDepartmentFilter(nextDept);

        const nextTown = sp.get('town') || saved.townFilter || 'all';
        setTownFilter(nextTown);

        const nextZone = sp.get('zone') || saved.zoneFilter || 'all';
        setZoneFilter(nextZone);

        const nextDivision = sp.get('division') || saved.divisionFilter || 'all';
        setDivisionFilter(nextDivision);

        const nextDateFrom = hasUrlParams ? (sp.get('date_from') ?? '') : (saved.dateFrom ?? '');
        setDateFrom(nextDateFrom);

        const nextDateTo = hasUrlParams ? (sp.get('date_to') ?? '') : (saved.dateTo ?? '');
        setDateTo(nextDateTo);

        const nextTsoComment = sp.get('tso_comment') || saved.tsoCommentFilter || 'all';
        setTsoCommentFilter(nextTsoComment);

        const nextTsoFlag = sp.get('tso_flag') || saved.tsoFlagFilter || 'all';
        setTsoFlagFilter(nextTsoFlag);

        const rawPage = sp.get('page') || saved.currentPage || 1;
        const pageFromSource = parseInt(String(rawPage), 10);
        if (!Number.isNaN(pageFromSource) && pageFromSource > 0) {
            setCurrentPage(pageFromSource);
        }

        const rawPerPage = sp.get('per_page') || saved.itemsPerPage || 10;
        const perPageFromSource = parseInt(String(rawPerPage), 10);
        if (!Number.isNaN(perPageFromSource) && perPageFromSource > 0) {
            setItemsPerPage(perPageFromSource);
        }

        setIsStateHydrated(true);
    }, [storageKey]);

    // Persist tab, all filters, and pagination to both URL query string and sessionStorage
    useEffect(() => {
        if (!isStateHydrated || typeof window === 'undefined') return;

        const stateSnapshot = {
            activeTab,
            searchTerm,
            fileIdFilter,
            subjectFilter,
            statusFilter,
            departmentFilter,
            townFilter,
            zoneFilter,
            divisionFilter,
            dateFrom,
            dateTo,
            tsoCommentFilter,
            tsoFlagFilter,
            currentPage,
            itemsPerPage
        };

        try {
            window.sessionStorage.setItem(storageKey, JSON.stringify(stateSnapshot));
        } catch (e) {
            // Ignore storage quota/privacy errors
        }

        const sp = new URLSearchParams();
        if (activeTab) sp.set('tab', activeTab);
        if (searchTerm) sp.set('q', searchTerm);
        if (fileIdFilter) sp.set('file_id', fileIdFilter);
        if (subjectFilter) sp.set('subject', subjectFilter);
        if (statusFilter !== 'all') sp.set('status', statusFilter);
        if (departmentFilter !== 'all') sp.set('department', departmentFilter);
        if (townFilter !== 'all') sp.set('town', townFilter);
        if (zoneFilter !== 'all') sp.set('zone', zoneFilter);
        if (divisionFilter !== 'all') sp.set('division', divisionFilter);
        if (dateFrom) sp.set('date_from', dateFrom);
        if (dateTo) sp.set('date_to', dateTo);
        if (tsoCommentFilter !== 'all') sp.set('tso_comment', tsoCommentFilter);
        if (tsoFlagFilter !== 'all') sp.set('tso_flag', tsoFlagFilter);
        if (currentPage > 1) sp.set('page', String(currentPage));
        if (itemsPerPage !== 10) sp.set('per_page', String(itemsPerPage));

        const queryString = sp.toString();
        const nextUrl = queryString ? `${window.location.pathname}?${queryString}` : window.location.pathname;
        window.history.replaceState(window.history.state, '', nextUrl);
    }, [
        isStateHydrated,
        storageKey,
        activeTab,
        searchTerm,
        fileIdFilter,
        subjectFilter,
        statusFilter,
        departmentFilter,
        townFilter,
        zoneFilter,
        divisionFilter,
        dateFrom,
        dateTo,
        tsoCommentFilter,
        tsoFlagFilter,
        currentPage,
        itemsPerPage
    ]);
    useEffect(() => {
        fetchStatuses();
        fetchDepartments();
        fetchFilterOptions();
    }, []);

const filterResetKey = JSON.stringify({
        activeTab,
        searchTerm,
        fileIdFilter,
        subjectFilter,
        statusFilter,
        departmentFilter,
        townFilter,
        zoneFilter,
        divisionFilter,
        dateFrom,
        dateTo,
        tsoCommentFilter,
        tsoFlagFilter
    });
    const lastFilterResetKeyRef = useMemo(() => ({ current: null }), []);

    useEffect(() => {
        if (!isStateHydrated) return;
        if (lastFilterResetKeyRef.current === null) {
            lastFilterResetKeyRef.current = filterResetKey;
            return;
        }
        if (lastFilterResetKeyRef.current !== filterResetKey) {
            lastFilterResetKeyRef.current = filterResetKey;
            setCurrentPage(1);
        }
    }, [isStateHydrated, filterResetKey, lastFilterResetKeyRef]);

    const fetchFiles = async () => {
        if (!efilingUserId) return;
        try {
            // Build query parameters
            const params = new URLSearchParams();
            params.append('limit', '500'); // Increased limit for better filtering

            if (activeTab === 'closed') {
                params.append('created_by', efilingUserId);
                params.append('status_id', '7');
            } else if (activeTab === 'discarded') {
                params.append('created_by', efilingUserId);
                params.append('status_id', '9');
            } else if (isExternal) {
                params.append('assigned_to', efilingUserId);
            } else if (activeTab === 'mine') {
                params.append('created_by', efilingUserId);
            } else if (activeTab === 'cc') {
                params.append('cc_to', efilingUserId);
            } else if (activeTab === 'flagged_by_tso') { 
                params.append('tso_flag', 'true');
                params.append('assigned_to', efilingUserId);
            } else {
                params.append('assigned_to', efilingUserId);
            }

            // Apply filters
            if (debouncedFileId) params.append('file_id', debouncedFileId);
            if (debouncedSubject) params.append('subject_search', debouncedSubject);
            if (fileIdFilter) params.append('file_id', fileIdFilter);
            if (townFilter !== 'all') params.append('town_id', townFilter);
            if (zoneFilter !== 'all') params.append('zone_id', zoneFilter);
            if (divisionFilter !== 'all') params.append('division_id', divisionFilter);
            if (subjectFilter) params.append('subject_search', subjectFilter);
            if (dateFrom) params.append('date_from', dateFrom);
            if (departmentFilter !== 'all') params.append('department_id', departmentFilter); 
            if (dateTo) params.append('date_to', dateTo);
            if (statusFilter !== 'all') params.append('status_id', statusFilter);

            const response = await fetch(`/api/efiling/files?${params.toString()}`);
            const json = response.ok ? await response.json() : { files: [] };
            const fileList = Array.isArray(json.files) ? json.files : [];

            if (activeTab === 'mine') {
                setMyFiles(fileList);
            } else if (activeTab === 'cc') {
                setCcFiles(fileList);
            } else if (activeTab === 'closed') {
                setClosedFiles(fileList);
            } else if (activeTab === 'discarded') {
                setDiscardedFiles(fileList);
            } else if (activeTab === 'flagged_by_tso') { 
                setFlaggedFiles(fileList);
            } else {
                setAssignedToMe(fileList);
            }

            if (session?.user?.id) {
                logEfilingUserAction({
                    user_id: session.user.id,
                    action_type: EFILING_ACTIONS.FILE_VIEWED,
                    description: `Accessed files list - found ${fileList.length} files`,
                    entity_type: 'files_list',
                    entity_name:
                        activeTab === 'mine'
                            ? 'My Files List'
                            : activeTab === 'cc'
                              ? 'CC Files List'
                              : 'Assigned Files List'
                });
            }
        } catch (error) {
            console.error('Error fetching files:', error);
            toast({
                title: "Error",
                description: "Failed to load your files",
                variant: "destructive",
            });
        } finally {
            setLoading(false);
        }
    };

    const fetchFilterOptions = async () => {
        try {
            const response = await fetch('/api/efiling/files/filter-options');
            if (response.ok) {
                const data = await response.json();
                setFilterOptions({
                    towns: Array.isArray(data.towns) ? data.towns : [],
                    zones: Array.isArray(data.zones) ? data.zones : [],
                    divisions: Array.isArray(data.divisions) ? data.divisions : [],
                    departments: Array.isArray(data.departments) ? data.departments : [] 
                });
            }
        } catch (error) {
            console.error('Error fetching filter options:', error);
        }
    };

    const fetchStatuses = async () => {
        try {
            const response = await fetch('/api/efiling/file-status');
            if (response.ok) {
                const data = await response.json();
                setStatuses(Array.isArray(data) ? data : []);
            }
        } catch (error) {
            console.error('Error fetching statuses:', error);
        }
    };
    const fetchDepartments = async () => {
        try {
            const response = await fetch('/api/efiling/departments');
            if (response.ok) {
                const data = await response.json();
                setdepartments(Array.isArray(data) ? data : []);
            }
        } catch (error) {
            console.error('Error fetching departments:', error);
        }
    };

const filterRows = (rows) => {
        return rows.filter((file) => {
            // General search (file number search)
            const matchesSearch = searchTerm
                ? (file.file_number || "").toString().toLowerCase().includes(searchTerm.toLowerCase())
                : true;

            const hasTsoComment = Boolean(commentHtmlToPlainText(file.tso_recommendation_comment || '').trim());
            const matchesTsoComment =
                tsoCommentFilter === 'all'
                    ? true
                    : tsoCommentFilter === 'added'
                      ? hasTsoComment
                      : !hasTsoComment;

            const isFlagged = file.tso_flag === true || file.tso_flag === 'true';
            const matchesTsoFlag =
                tsoFlagFilter === 'all'
                    ? true
                    : tsoFlagFilter === 'flagged'
                      ? isFlagged
                      : !isFlagged;

            return matchesSearch && matchesTsoComment && matchesTsoFlag;
        });
    };

    const filteredMyFiles = useMemo(() => filterRows(myFiles), [myFiles, searchTerm, tsoCommentFilter, tsoFlagFilter]);
    const filteredAssignedFiles = useMemo(() => filterRows(assignedToMe), [assignedToMe, searchTerm, tsoCommentFilter, tsoFlagFilter]);
    const filteredCcFiles = useMemo(() => filterRows(ccFiles), [ccFiles, searchTerm, tsoCommentFilter, tsoFlagFilter]);
    const filteredClosedFiles = useMemo(() => filterRows(closedFiles), [closedFiles, searchTerm, tsoCommentFilter, tsoFlagFilter]);
    const filteredFlaggedFiles = useMemo(() => {
        const baseFiltered = filterRows(flaggedFiles);
        return baseFiltered.filter(file => file.tso_flag === true || file.tso_flag === 'true' || file.tso_recommendation_comment );
    }, [flaggedFiles, searchTerm, tsoCommentFilter, tsoFlagFilter]);
    
;

        // Triggers OTP Modal
    const handleInitiateCloseFile = (file) => {
        setFileToClose(file);
        setShowCloseOtpModal(true);
    };

    // Called after OTP Verification is successful
    const executeCloseFile = async () => {
        if (!fileToClose) return;

        setClosingId(fileToClose.id);
        try {
            const res = await fetch('/api/efiling/files/close', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ file_id: fileToClose.id })
            });

            const data = await res.json();

            if (res.ok) {
                toast({ title: "Success", description: data.message });
                fetchFiles();
            } else {
                toast({
                    title: "Close Failed",
                    description: data.error || "Failed to close file",
                    variant: "destructive"
                });
            }
        } catch (err) {
            toast({ title: "Error", description: "Close request failed", variant: "destructive" });
        } finally {
            setClosingId(null);
            setFileToClose(null);
        }
    };

    const handlePageChange = (page) => {
        setCurrentPage(page);
    };

    const handleItemsPerPageChange = (newItemsPerPage) => {
        setItemsPerPage(newItemsPerPage);
        setCurrentPage(1);
    };



    const filteredDiscardedFiles = useMemo(() => filterRows(discardedFiles), [discardedFiles, searchTerm, tsoCommentFilter, tsoFlagFilter])
    const handleInitiateDiscardFile = (file) => {
        setFileToDiscard(file);
        setShowDiscardOtpModal(true);
    };

    const executeDiscardFile = async () => {
        if (!fileToDiscard) return;

        setDiscardingId(fileToDiscard.id);
        try {
            const res = await fetch('/api/efiling/files/discard', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ file_id: fileToDiscard.id })
            });

            const data = await res.json();

            if (res.ok) {
                toast({ title: "Success", description: data.message });
                fetchFiles();
            } else {
                toast({
                    title: "Discard Failed",
                    description: data.error || "Failed to discard file",
                    variant: "destructive"
                });
            }
        } catch (err) {
            toast({ title: "Error", description: "Discard request failed", variant: "destructive" });
        } finally {
            setDiscardingId(null);
            setFileToDiscard(null);
        }
    };
    const getStatusBadge = (file) => {
        const status = file.status_code;
        const statusConfig = {
            'DRAFT': { variant: 'secondary', icon: FileText },
            'IN_PROGRESS': { variant: 'default', icon: Clock },
            'PENDING_APPROVAL': { variant: 'default', icon: AlertCircle },
            'APPROVED': { variant: 'default', icon: CheckCircle },
            'REJECTED': { variant: 'destructive', icon: AlertCircle },
            'COMPLETED': { variant: 'default', icon: CheckCircle }
        };

        const config = statusConfig[status] || { variant: 'secondary', icon: FileText };
        const IconComponent = config.icon;

        return (
            <Badge
                variant={config.variant}
                className="flex items-center gap-1"
                style={file.status_color ? { backgroundColor: file.status_color, color: '#fff' } : undefined}
            >
                <IconComponent className="w-3 h-3" />
                {(file.status_name || status || '').replace('_', ' ')}
            </Badge>
        );
    };

    const formatTimeRemaining = (file) => {
        if (!file?.sla_deadline) return '-';
        if (file.sla_paused) return 'Paused';
        if (file.is_sla_breached) return 'Breached';

        const minutesRemaining = file.minutes_remaining ?? Math.floor((new Date(file.sla_deadline).getTime() - Date.now()) / 60000);
        if (Number.isNaN(minutesRemaining)) return '-';
        if (minutesRemaining <= 0) return 'Breached';

        const days = Math.floor(minutesRemaining / 1440);
        const hours = Math.floor((minutesRemaining % 1440) / 60);
        const minutes = minutesRemaining % 60;

        if (days > 0) return `${days}d ${hours}h`;
        if (hours > 0) return `${hours}h ${minutes}m`;
        return `${minutes}m`;
    };

    const handleCreateFile = () => {
        // Log file creation attempt
        if (session?.user?.id) {
            logEfilingUserAction({
                user_id: session.user.id,
                action_type: EFILING_ACTIONS.FILE_CREATED,
                description: 'Initiated new file creation',
                entity_type: 'file_creation',
                entity_name: 'New E-Filing File'
            });
        }
        router.push('/efilinguser/files/new');
    };

    const handleEditDocument = (fileId) => {
        // Log document edit action
        if (session?.user?.id) {
            logEfilingUserAction({
                user_id: session.user.id,
                action_type: EFILING_ACTIONS.DOCUMENT_EDITED,
                description: `Initiated document editing for file ${fileId}`,
                file_id: fileId
            });
        }
        router.push(`/efilinguser/files/${fileId}/edit-document`);
    };

    const handleViewFile = (fileId) => {
        // Log file view action
        if (session?.user?.id) {
            logEfilingUserAction({
                user_id: session.user.id,
                action_type: EFILING_ACTIONS.FILE_VIEWED,
                description: `Viewed file ${fileId}`,
                file_id: fileId
            });
        }
        router.push(`/efilinguser/files/${fileId}`);
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center h-96">
                <div className="text-lg">Loading files...</div>
            </div>
        );
    }

    return (
        <div className="container mx-auto px-4 py-6">
            {/* Header */}
            <div className="flex items-center justify-between mb-6">
                <div>
                    <h1 className="text-3xl font-bold text-gray-900">My Files</h1>
                    <p className="text-gray-600 mt-2">
                        {isExternal ? "Files marked to me" : "Files I created or that are assigned to me"}
                    </p>
                </div>
                {!isExternal && (
                    <Button onClick={handleCreateFile} className="bg-blue-600 hover:bg-blue-700">
                        <Plus className="w-4 h-4 mr-2" />
                        Create New File
                    </Button>
                )}
            </div>

            <Card className="mb-6">
                <CardHeader>
                    <CardTitle className="flex items-center">
                        <Search className="w-5 h-5 mr-2" />
                        Filters
                    </CardTitle>
                </CardHeader>
                <CardContent>
                    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
                        <div>
                            <Label htmlFor="file-search" className="mb-1 block text-sm font-medium">File Number</Label>
                            <div className="relative">
                                <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                                <Input
                                    id="file-search"
                                    placeholder="Search by file number"
                                    value={searchTerm}
                                    onChange={(event) => setSearchTerm(event.target.value)}
                                    className="pl-9"
                                />
                            </div>
                        </div>
                        <div>
                            <Label htmlFor="file-id" className="mb-1 block text-sm font-medium">File ID</Label>
                            <Input
                                id="file-id"
                                type="number"
                                placeholder="Enter file ID"
                                value={fileIdFilter}
                                onChange={(event) => setFileIdFilter(event.target.value)}
                            />
                        </div>
                        <div>
                            <Label htmlFor="subject" className="mb-1 block text-sm font-medium">Subject</Label>
                            <Input
                                id="subject"
                                placeholder="Search by subject"
                                value={subjectFilter}
                                onChange={(event) => setSubjectFilter(event.target.value)}
                            />
                        </div>
                        <div>
                            <Label className="mb-1 block text-sm font-medium">Status</Label>
                            <Select value={statusFilter} onValueChange={setStatusFilter}>
                                <SelectTrigger>
                                    <SelectValue placeholder="All statuses" />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="all">All statuses</SelectItem>
                                    {statuses.map((status) => (
                                        <SelectItem key={status.id} value={String(status.id)}>
                                            {status.name}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                        <div>
                            <Label className="mb-1 block text-sm font-medium">Department</Label>
                            <Select value={departmentFilter} onValueChange={setDepartmentFilter}>
                                <SelectTrigger>
                                    <SelectValue placeholder="All departments" />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="all">All departments</SelectItem>
                                    {departments.map((dept) => (
                                        <SelectItem key={dept.id} value={String(dept.id)}>
                                            {dept.name}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                        <div>
                            <Label htmlFor="date-from" className="mb-1 block text-sm font-medium">Date From</Label>
                            <Input
                                id="date-from"
                                type="date"
                                value={dateFrom}
                                onChange={(event) => setDateFrom(event.target.value)}
                            />
                        </div>
                        <div>
                            <Label htmlFor="date-to" className="mb-1 block text-sm font-medium">Date To</Label>
                            <Input
                                id="date-to"
                                type="date"
                                value={dateTo}
                                onChange={(event) => setDateTo(event.target.value)}
                            />
                        </div>
                        {isTSO && (
                            <>
                                <div>
                                    <Label className="mb-1 block text-sm font-medium">TSO Comment</Label>
                                    <Select value={tsoCommentFilter} onValueChange={setTsoCommentFilter}>
                                        <SelectTrigger>
                                            <SelectValue placeholder="All" />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="all">All</SelectItem>
                                            <SelectItem value="added">TSO Comment Added</SelectItem>
                                            <SelectItem value="no_comment">No Comment</SelectItem>
                                        </SelectContent>
                                    </Select>
                                </div>
                                <div>
                                    <Label className="mb-1 block text-sm font-medium">TSO Flag Status</Label>
                                    <Select value={tsoFlagFilter} onValueChange={setTsoFlagFilter}>
                                        <SelectTrigger>
                                            <SelectValue placeholder="All" />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="all">All</SelectItem>
                                            <SelectItem value="flagged">Flagged</SelectItem>
                                            <SelectItem value="not_flagged">Not Flagged</SelectItem>
                                        </SelectContent>
                                    </Select>
                                </div>
                            </>
                        )}
                       
                    </div>
                    <div className="flex justify-end mt-4">
                        <Button
                            variant="outline"
                            onClick={() => {
                                setSearchTerm('');
                                setFileIdFilter('');
                                setStatusFilter('all');
                                setTownFilter('all');
                                setZoneFilter('all');
                                setDivisionFilter('all');
                                setDepartmentFilter('all');
                                setTsoCommentFilter('all');
                                setTsoFlagFilter('all');

                                setSubjectFilter('');
                                setDateFrom('');
                                setDateTo('');
                                setCurrentPage(1);
                                if (typeof window !== 'undefined') {
                                    try {
                                        window.sessionStorage.removeItem(storageKey);
                                    } catch (e) {}
                                }
                            }}
                        >
                            Reset Filters
                        </Button>
                    </div>
                </CardContent>
            </Card>

            <Tabs value={activeTab} onValueChange={(value) => { setActiveTab(value); setCurrentPage(1); }}>
                <TabsList>
                    {!isExternal && <TabsTrigger value="mine">My Files</TabsTrigger>}
                    {((roleCode || '').toString().toUpperCase() != 'CEO' ) && (
                        <TabsTrigger value="assigned">Marked To Me</TabsTrigger>
                    )}
                    {((roleCode || '').toString().toUpperCase() === 'CEO' || (session?.user?.role || '').toString().toUpperCase() === 'CEO') && (
                        <TabsTrigger value="flagged_by_tso">Marked to Me (Falgged by TSO)</TabsTrigger>
                    )}
                    {!isExternal && <TabsTrigger value="cc">CC Files</TabsTrigger>}
                    {!isExternal && <TabsTrigger value="closed">Files Closed by You</TabsTrigger>}
                    {!isExternal && <TabsTrigger value="discarded">Files Discarded by You</TabsTrigger>}

                </TabsList>

                <TabsContent value="mine">
                    {renderFilesTable(
                        filteredMyFiles,
                        currentPage,
                        itemsPerPage,
                        handlePageChange,
                        handleItemsPerPageChange,
                        (fileId) => router.push(`/efilinguser/files/${fileId}`),
                        (fileId) => router.push(`/efilinguser/files/${fileId}/edit-document`),
                        setMarkModalFile,
                        efilingUserId,
                        isGlobal,
                        getStatusBadge,
                        formatTimeRemaining,
                        false, 
                        handleInitiateCloseFile, 
                        handleInitiateDiscardFile, 
                        closingId, 
                        discardingId,
                        roleCode,
                        session?.user?.role
                    )}
                </TabsContent>

                <TabsContent value="assigned">
                    {renderFilesTable(
                        filteredAssignedFiles,
                        currentPage,
                        itemsPerPage,
                        handlePageChange,
                        handleItemsPerPageChange,
                        (fileId) => router.push(`/efilinguser/files/${fileId}`),
                        (fileId) => router.push(`/efilinguser/files/${fileId}/edit-document`),
                        setMarkModalFile,
                        efilingUserId,
                        isGlobal,
                        getStatusBadge,
                        formatTimeRemaining,
                        false, 
                        handleInitiateCloseFile, 
                        handleInitiateDiscardFile, 
                        closingId, 
                        discardingId,
                        roleCode,
                        session?.user?.role
                    )}
                </TabsContent>

                <TabsContent value="flagged_by_tso">
                    {renderFilesTable(
                        filteredFlaggedFiles,
                        currentPage,
                        itemsPerPage,
                        handlePageChange,
                        handleItemsPerPageChange,
                        (fileId) => router.push(`/efilinguser/files/${fileId}`),
                        (fileId) => router.push(`/efilinguser/files/${fileId}/edit-document`),
                        setMarkModalFile,
                        efilingUserId,
                        isGlobal,
                        getStatusBadge,
                        formatTimeRemaining,
                        false, 
                        handleInitiateCloseFile, 
                        handleInitiateDiscardFile, 
                        closingId, 
                        discardingId,
                        roleCode,
                        session?.user?.role,
                        true 
                    )}
                </TabsContent>

                <TabsContent value="cc">
                    {renderFilesTable(
                        filteredCcFiles,
                        currentPage,
                        itemsPerPage,
                        handlePageChange,
                        handleItemsPerPageChange,
                        (fileId) => router.push(`/efilinguser/files/${fileId}`),
                        (fileId) => router.push(`/efilinguser/files/${fileId}/edit-document`),
                        setMarkModalFile,
                        efilingUserId,
                        isGlobal,
                        getStatusBadge,
                        formatTimeRemaining,
                        true, 
                        handleInitiateCloseFile, 
                        handleInitiateDiscardFile, 
                        closingId, 
                        discardingId,
                        roleCode,
                        session?.user?.role
                    )}
                </TabsContent>
                <TabsContent value="closed">
                    {renderClosedFilesTable(
                        filteredClosedFiles, currentPage, itemsPerPage, handlePageChange, handleItemsPerPageChange,
                        (fileId) => router.push(`/efilinguser/files/${fileId}`), getStatusBadge
                    )}
                </TabsContent>

                <TabsContent value="discarded">
                    {renderClosedFilesTable(
                        filteredDiscardedFiles, currentPage, itemsPerPage, handlePageChange, handleItemsPerPageChange,
                        (fileId) => router.push(`/efilinguser/files/${fileId}`), getStatusBadge, "Discarded Files Archive"
                    )}
                </TabsContent>
            </Tabs>
            {markModalFile && (
                <MarkToModal
                    showMarkToModal={Boolean(markModalFile)}
                    fileId={markModalFile.id}
                    fileNumber={markModalFile.file_number}
                    subject={markModalFile.subject}
                    onClose={() => {
                        setMarkModalFile(null);
                        fetchFiles();
                    }}
                />
            )}
            {/* OTP Verification Modal for Closing File */}
            <OTPVerificationModal
                show={showCloseOtpModal}
                onClose={() => {
                    setShowCloseOtpModal(false);
                    setFileToClose(null);
                }}
                onVerify={executeCloseFile}
                efilingUserId={efilingUserId}
                purpose="close_file"
            />

            {/* OTP Verification Modal for Discarding File */}
            <OTPVerificationModal
                show={showDiscardOtpModal}
                onClose={() => {
                    setShowDiscardOtpModal(false);
                    setFileToDiscard(null);
                }}
                onVerify={executeDiscardFile}
                efilingUserId={efilingUserId}
                purpose="discard_file"
            />
        </div>
    );
}

const calculateFileAging = (createdAt) => {
        const created = new Date(createdAt);
        const now = new Date();
        const diffTime = Math.abs(now - created);
        const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));

        if (diffDays === 0) return "Today";
        if (diffDays < 30) return `${diffDays} day${diffDays > 1 ? 's' : ''}`;

        const diffMonths = Math.floor(diffDays / 30);
        if (diffMonths < 12) return `${diffMonths} month${diffMonths > 1 ? 's' : ''}`;

        const diffYears = Math.floor(diffDays / 365);
        return `${diffYears} year${diffYears > 1 ? 's' : ''}`;
    };

function renderFilesTable(
    rows,
    currentPage,
    itemsPerPage,
    handlePageChange,
    handleItemsPerPageChange,
    handleView,
    handleEdit,
    handleMark,
    efilingUserId,
    isGlobal,
    getStatusBadge,
    formatTimeRemaining,
    isCcTab = false, 
    handleCloseFile = null, 
    handleDiscardFile = null,
    closingId = null,
    discardingId = null,
    roleCode = '',
    sessionUserRole = '',
    forceShowTsoColumns = false
) {
    // Check if user is CEO
    const isCEO = (roleCode || '').toString().toUpperCase() === 'CEO' || 
                  (sessionUserRole || '').toString().toUpperCase() === 'CEO';

    const isTSO = (roleCode || '').toString().toUpperCase() === 'TSO_CEO_SEC'; 

    // Determine whether to display TSO recommendation columns & flags
    const showTsoColumns = forceShowTsoColumns || isCEO || (isCcTab && isTSO);

    // Calculate pagination for this specific table
    const totalPages = Math.ceil(rows.length / itemsPerPage);
    const startIndex = (currentPage - 1) * itemsPerPage;
    const endIndex = startIndex + itemsPerPage;
    const paginatedRows = rows.slice(startIndex, endIndex);

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center">
                    <FileText className="w-5 h-5 mr-2" />
                    {isCcTab ? 'CC Files' : 'Files'} ({rows.length})
                </CardTitle>
            </CardHeader>
            <CardContent>
                {rows.length === 0 ? (
                    <div className="text-center py-12 text-gray-500">
                        <FileText className="w-16 h-16 mx-auto mb-4 text-gray-300" />
                        <h3 className="text-lg font-medium mb-2">No files found</h3>
                        <p className="text-sm mb-4">
                            {isCcTab
                                ? 'No files have been carbon-copied (CC) to you yet'
                                : 'No files in this list'}
                        </p>
                    </div>
                ) : (
                    <div className="overflow-x-auto">
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>File Number</TableHead>
                                    <TableHead>Subject</TableHead>
                                    <TableHead>Created By</TableHead>
                                    <TableHead>Currently Marked To</TableHead>
                                    <TableHead>Last Signed By</TableHead>
                                    {/* CEO specific columns in Marked To Me */}
                                    {showTsoColumns && (
                                        <>
                                            <TableHead>TSO Comment</TableHead>
                                            <TableHead>Comment Date/Time</TableHead>
                                            <TableHead>TSO Flag Status</TableHead>
                                        </>
                                    )}
                                    <TableHead>Status</TableHead>
                                    <TableHead>TAT</TableHead>
                                    <TableHead>Created</TableHead>
                                    <TableHead>File Aging</TableHead>
                                    <TableHead>Actions</TableHead> 
                                </TableRow>
                            </TableHeader> 
                            <TableBody>
                                {paginatedRows.map((file) => {
                                    const isCreator = Number(file.created_by) === Number(efilingUserId);
                                    const isAssignee = Number(file.assigned_to) === Number(efilingUserId);
                                    const canEdit = !isCcTab && (isCreator || isGlobal);
                                    const canMark = !isCcTab && handleMark && (isCreator || isAssignee || isGlobal);
                                    const isClosed = file.status_code === 'CLOSED' || Number(file.status_id) === 7;
                                    const isInProgress = file.status_code === 'IN_PROGRESS' || Number(file.status_id) === 3;
                                    const isDraft = file.status_code === 'DRAFT' || Number(file.status_id) === 1;

                                    const isDiscardable = isCreator && isAssignee && (isDraft || isInProgress) && !isClosed;
                                    return (
                                        <TableRow key={file.id} className="hover:bg-gray-50">
                                            <TableCell className="font-medium">
                                                <div className="flex items-center space-x-2">
                                                    <FileText className="w-4 h-4 text-blue-600" />
                                                    <span>{file.file_number}</span>
                                                    {isCcTab && (
                                                        <Badge variant="outline" className="text-violet-700 border-violet-200 bg-violet-50">
                                                            CC
                                                        </Badge>
                                                    )}
                                                </div>
                                            </TableCell>
                                            <TableCell>
                                                <div className="max-w-xs truncate" title={file.subject}>
                                                    {file.subject || 'No subject'}
                                                </div>
                                            </TableCell>
                                            <TableCell>
                                                <span className="text-sm">{file.creator_user_name || '-'}</span>
                                            </TableCell>
                                            <TableCell>
                                                <div className="flex items-center gap-2 text-sm">
                                                    {file.current_assignee_user_name ? (
                                                        <>
                                                            {file.assigned_to_role_name && (
                                                                <Badge variant="secondary">{file.assigned_to_role_name}</Badge>
                                                            )}
                                                            <span>{file.current_assignee_user_name}</span>
                                                        </>
                                                    ) : (
                                                        <span className="text-gray-500">Unassigned</span>
                                                    )}
                                                </div>
                                            </TableCell>
                                            <TableCell>
                                                <span className="text-sm">{file.last_signed_by_name || '-'}</span>
                                            </TableCell>

                                            {/* Render CEO columns */}
                                            {showTsoColumns && (
                                                <>
                                                    <TableCell>
                                                        <div
                                                            className="max-w-xs text-xs text-violet-900 bg-violet-50 p-2 rounded border border-violet-200 line-clamp-4"
                                                            title={commentHtmlToPlainText(file.tso_recommendation_comment || '') || 'No comment'}
                                                        >
                                                            {file.tso_recommendation_comment ? (
                                                                <CommentHtmlDisplay html={file.tso_recommendation_comment} />
                                                            ) : (
                                                                'No comment'
                                                            )}
                                                        </div>
                                                    </TableCell>
                                                    <TableCell className="text-xs text-gray-600">
                                                        {file.tso_recommendation_timestamp 
                                                            ? new Date(file.tso_recommendation_timestamp).toLocaleString('en-US', {
                                                                year: 'numeric',
                                                                month: 'short',
                                                                day: 'numeric',
                                                                hour: '2-digit',
                                                                minute: '2-digit'
                                                            })
                                                            : '-'}
                                                    </TableCell>
                                                    <TableCell>
                                                        {file.tso_flag ? (
                                                            <Badge className="bg-red-600 text-white font-semibold">
                                                                ⚠️ Important Flagged by TSO
                                                            </Badge>
                                                        ) : (
                                                            <Badge variant="outline" className="text-gray-500 border-gray-300">
                                                                Normal
                                                            </Badge>
                                                        )}
                                                    </TableCell>
                                                </>
                                            )}
                                            <TableCell>{getStatusBadge(file)}</TableCell>
                                            <TableCell>
                                                <span className={`text-sm ${file.is_sla_breached ? 'text-red-600' : 'text-gray-700'}`}>
                                                    {formatTimeRemaining(file)}
                                                </span>
                                            </TableCell>
                                            <TableCell>
                                                <div className="flex items-center space-x-2">
                                                    <Calendar className="w-4 h-4 text-gray-500" />
                                                    <span className="text-sm">{new Date(file.created_at).toLocaleDateString()}</span>
                                                </div>
                                            </TableCell>
                                            <TableCell>
                                                <Badge variant="outline" className="bg-amber-50 text-amber-700 border-amber-200">
                                                    {calculateFileAging(file.created_at)}
                                                </Badge>
                                            </TableCell>
                                            <TableCell>
                                                <div className="flex items-center space-x-2">
                                                    <Button variant="outline" size="sm" onClick={() => handleView(file.id)}>
                                                        <Eye className="w-4 h-4 mr-1" />
                                                        View
                                                    </Button> 

                                                {/* Close File button for Creator when status is IN_PROGRESS and assigned to them */}
                                                {isCreator && isAssignee && isInProgress && !isClosed && handleCloseFile && (
                                                    <Button 
                                                        variant="outline" 
                                                        size="sm" 
                                                        className="text-red-600 border-red-200 hover:bg-red-50"
                                                        disabled={closingId === file.id}
                                                        onClick={() => handleCloseFile(file)}
                                                    >
                                                        <Lock className="w-4 h-4 mr-1" />
                                                        {closingId === file.id ? "Closing..." : "Close File"}
                                                    </Button>
                                                )}
                                                {/* Discard File button for Creator when status is DRAFT or IN_PROGRESS and assigned to them */}
                                                {isCreator && ((isDraft && !file.assigned_to) || (isInProgress && isAssignee)) && !isClosed && handleDiscardFile && (                                                        
                                                    <Button 
                                                            variant="outline" 
                                                            size="sm" 
                                                            className="text-gray-600 border-gray-300 hover:bg-gray-100"
                                                            disabled={discardingId === file.id}
                                                            onClick={() => handleDiscardFile(file)}
                                                        >
                                                            <Lock className="w-4 h-4 mr-1" />
                                                            {discardingId === file.id ? "Discarding..." : "Discard File"}
                                                        </Button>
                                                    )}
                                                    {canEdit && !isClosed && (
                                                        <Button variant="outline" size="sm" onClick={() => handleEdit(file.id)}>
                                                            <FileEdit className="w-4 h-4 mr-1" />
                                                            Edit
                                                        </Button>
                                                    )}
                                                    {/* {canMark && !isClosed && (
                                                        <Button variant="outline" size="sm" onClick={() => handleMark(file)}>
                                                            <Send className="w-4 h-4 mr-1" />
                                                            Mark To
                                                        </Button>
                                                    )} */}
                                                </div>
                                            </TableCell>
                                        </TableRow>
                                    );
                                })}
                            </TableBody>
                        </Table>
                    </div>
                )}

                {rows.length > 0 && (
                    <div className="mt-4">
                        <Pagination
                            currentPage={currentPage}
                            totalPages={totalPages}
                            totalItems={rows.length}
                            itemsPerPage={itemsPerPage}
                            onPageChange={handlePageChange}
                            onItemsPerPageChange={handleItemsPerPageChange}
                        />
                    </div>
                )}
            </CardContent>
        </Card>
    );
}

function renderClosedFilesTable(rows, currentPage, itemsPerPage, handlePageChange, handleItemsPerPageChange, handleView, getStatusBadge) {
    const totalPages = Math.ceil(rows.length / itemsPerPage);
    const paginatedRows = rows.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center">
                    <Lock className="w-5 h-5 mr-2" />
                    Closed Files Archive ({rows.length})
                </CardTitle>
            </CardHeader>
            <CardContent>
                {rows.length === 0 ? (
                    <div className="text-center py-12 text-gray-500">
                        <Lock className="w-16 h-16 mx-auto mb-4 text-gray-300" />
                        <h3 className="text-lg font-medium mb-2">No closed files found</h3>
                    </div>
                ) : (
                    <div className="overflow-x-auto">
                        <Table>
                            <TableHeader>
                                <TableRow>
                                    <TableHead>File Number</TableHead>
                                    <TableHead>Subject</TableHead>
                                    <TableHead>Status</TableHead>
                                    <TableHead>Closed At</TableHead>
                                    <TableHead>Actions</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {paginatedRows.map((file) => (
                                    <TableRow key={file.id} className="hover:bg-gray-50">
                                        <TableCell className="font-medium">{file.file_number}</TableCell>
                                        <TableCell>{file.subject || 'No subject'}</TableCell>
                                        <TableCell>{getStatusBadge(file)}</TableCell>
                                        <TableCell>{file.closed_at ? new Date(file.closed_at).toLocaleString() : '-'}</TableCell>
                                        <TableCell>
                                            <Button variant="outline" size="sm" onClick={() => handleView(file.id)}>
                                                <Eye className="w-4 h-4 mr-1" />
                                                View Archive
                                            </Button>
                                        </TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </div>
                )}
            </CardContent>
        </Card>
    );
}