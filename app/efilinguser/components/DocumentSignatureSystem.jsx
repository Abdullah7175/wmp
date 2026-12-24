"use client";

import { useState, useRef, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { OTPVerificationModal } from "@/components/OTPVerificationModal";
import { useToast } from "@/hooks/use-toast";
import { useEfilingUser } from "@/context/EfilingUserContext";
import { Pen, MessageSquare, User, Calendar, X, Edit, Trash2, Shield, Settings, Eye, EyeOff, CheckCircle, AlertCircle } from "lucide-react";
import SignatureCanvas from "react-signature-canvas";
import { useSession } from "next-auth/react";
import { buildSignatureCommentTimeline } from "@/lib/efilingSignatureCommentTimeline";
import CommentRichTextEditor, {
    CommentHtmlDisplay,
    commentHtmlToPlainText,
} from "@/components/CommentRichTextEditor";

export default function DocumentSignatureSystem({
    fileId,
    onSignatureAdded,
    onSignatureDeleted,
    onCommentAdded,
    userRole,
    canEditDocument,
    hasUserSigned = false,
    viewOnly = false,
    isMergedParent = false,
    mergedSignatures = null,
    mergedComments = null,
}) {
    const { data: session } = useSession();
    const { toast } = useToast();
    const { efilingUserId } = useEfilingUser();
    const [signatures, setSignatures] = useState([]);
    const [comments, setComments] = useState([]);
    const [showSignatureModal, setShowSignatureModal] = useState(false);
    const [showCommentModal, setShowCommentModal] = useState(false);
    const [userSignatures, setUserSignatures] = useState([]);
    const [showSignatureManager, setShowSignatureManager] = useState(false);
    const [signaturePosition, setSignaturePosition] = useState({ x: 0, y: 0 });
    const [commentText, setCommentText] = useState("");
    const [editingCommentId, setEditingCommentId] = useState(null);
    const [editCommentText, setEditCommentText] = useState("");
    const [showAuthModal, setShowAuthModal] = useState(false);
    const [pendingAction, setPendingAction] = useState(null);
    const [pendingSignatureData, setPendingSignatureData] = useState(null);
    const [actualUserRole, setActualUserRole] = useState(userRole || '');

    // New signature creation states
    const [signatureText, setSignatureText] = useState("");
    const [signatureFont, setSignatureFont] = useState("Arial");
    const [signatureColor, setSignatureColor] = useState("black");
    const [scannedSignatureFile, setScannedSignatureFile] = useState(null);
    const [activeSignatureTab, setActiveSignatureTab] = useState("draw");
    const [editingSignatureId, setEditingSignatureId] = useState(null);
    const [activeSignature, setActiveSignature] = useState(null);
    const [fileData, setFileData] = useState(null);
    const sigCanvasRef = useRef(null);
    const documentRef = useRef(null);
    const fileInputRef = useRef(null);

    // Signature fonts
    const signatureFonts = [
        { value: "Arial", label: "Arial" },
        { value: "Times New Roman", label: "Times New Roman" },
        { value: "Courier New", label: "Courier New" },
        { value: "Georgia", label: "Georgia" },
        { value: "Verdana", label: "Verdana" },
        { value: "Palatino", label: "Palatino" },
        { value: "Garamond", label: "Garamond" },
        { value: "Bookman", label: "Bookman" }
    ];

    const isFileClosed = fileData?.status_id === 7 ;
    const isFileDiscarded = fileData?.status_id === 9 ;


    // Fetch user role if not provided
    useEffect(() => {
        if (!userRole && efilingUserId) {
            fetchUserRole();
        } else if (userRole) {
            setActualUserRole(userRole);
        }
    }, [userRole, efilingUserId]);

    // Load existing signatures and comments
    useEffect(() => {
        if (fileId) {
            loadFileDetails();
            loadUserSignatures();
            if (!isMergedParent) {
                loadSignatures();
                loadComments();
            }
        }
    }, [fileId, efilingUserId, isMergedParent]);

    // Sync merged parent + child arrays when viewing a merged parent file
    useEffect(() => {
        if (!isMergedParent) return;
        if (Array.isArray(mergedSignatures)) {
            setSignatures(mergedSignatures);
        }
        if (Array.isArray(mergedComments)) {
            setComments(mergedComments);
        }
    }, [isMergedParent, mergedSignatures, mergedComments]);

    const loadFileDetails = async () => {
    try {
        const response = await fetch(`/api/efiling/files/${fileId}`);
        if (response.ok) {
            const data = await response.json();
            setFileData(data);
        }
    } catch (error) {
        console.error('Error loading file details:', error);
    }
};

// Ensure canEditComment evaluates both session user id and efilingUserId
const canEditComment = (comment) => {
    if (isFileClosed || isFileDiscarded) return false;
    if (['superadmin', 'CEO', 'Chief IT Officer'].includes(userRole || actualUserRole)) {
        return true;
    }

    if (!comment || !fileData) return false;

    const currentIds = [
        session?.user?.id ? String(session.user.id) : null,
        efilingUserId ? String(efilingUserId) : null
    ].filter(Boolean);

    if (currentIds.length === 0) return false;

    // 1. Is user the comment owner?
    const isCommentOwner = currentIds.includes(String(comment.user_id));
    if (!isCommentOwner) return false;

    // 2. Is file currently with user or newly created by user (assigned_to === null)?
    const isAssignedToUser = fileData.assigned_to !== null && fileData.assigned_to !== undefined && currentIds.includes(String(fileData.assigned_to));
    const isCreatorAtInitialState = (fileData.assigned_to === null || fileData.assigned_to === undefined) && currentIds.includes(String(fileData.created_by));

    return isAssignedToUser || isCreatorAtInitialState;
};

const handleEditComment = async (commentId) => {
    if (isFileClosed || isFileDiscarded) {
            toast({
                title: "Error",
                description: "Cannot delete comments on a closed or Discarded file.",
                variant: "destructive",
            });
            return;
        }
   
    try {
        const userIdToPass = efilingUserId || session?.user?.id;
        const response = await fetch(`/api/efiling/files/${fileId}/comments/${commentId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ 
                text: editCommentText,
                user_id: userIdToPass 
            })
        });

        if (response.ok) {
            setComments(prev => prev.map(comment =>
                comment.id === commentId
                    ? { ...comment, text: editCommentText, edited: true, edited_at: new Date().toISOString() }
                    : comment
            ));
            setEditingCommentId(null);
            setEditCommentText("");
            toast({
                title: "Comment Updated",
                description: "Your comment has been updated.",
            });
        } else {
            throw new Error('Failed to update comment');
        }
    } catch (error) {
        toast({
            title: "Error",
            description: "Failed to update comment. Please try again.",
            variant: "destructive",
        });
    }
};

const handleDeleteComment = async (commentId) => {
    try {
        const userIdToPass = efilingUserId || session?.user?.id;
        const response = await fetch(`/api/efiling/files/${fileId}/comments/${commentId}?userId=${userIdToPass}`, {
            method: 'DELETE'
        });

        if (response.ok) {
            setComments(prev => prev.filter(comment => comment.id !== commentId));
            toast({
                title: "Comment Deleted",
                description: "Your comment has been deleted.",
            });
        } else {
            throw new Error('Failed to delete comment');
        }
    } catch (error) {
        toast({
            title: "Error",
            description: "Failed to delete comment. Please try again.",
            variant: "destructive",
        });
    }
};

    const fetchUserRole = async () => {
        if (!efilingUserId || !session?.user?.id) return;
        try {
            const response = await fetch(`/api/efiling/users/profile?userId=${session.user.id}`);
            if (response.ok) {
                const data = await response.json();
                // Check various possible fields for role name/code
                if (data.role_name) {
                    setActualUserRole(data.role_name);
                } else if (data.role_code) {
                    setActualUserRole(data.role_code);
                } else if (data.user?.role_name) {
                    setActualUserRole(data.user.role_name);
                } else if (data.user?.role_code) {
                    setActualUserRole(data.user.role_code);
                }
            }
        } catch (error) {
            console.error('Error fetching user role:', error);
        }
    };

    // Initialize canvas when signature modal opens
    useEffect(() => {
        if (showSignatureModal && activeSignatureTab === "draw") {
            // Small delay to ensure the canvas is rendered
            const timer = setTimeout(() => {
                if (sigCanvasRef.current) {
                    console.log('Canvas initialized successfully');
                }
            }, 100);
            return () => clearTimeout(timer);
        }
    }, [showSignatureModal, activeSignatureTab]);

    const loadSignatures = async () => {
        try {
            const response = await fetch(`/api/efiling/files/${fileId}/signatures`);
            if (response.ok) {
                const data = await response.json();
                setSignatures(data);
            } 
        } catch (error) {
            console.error('Error loading signatures:', error);
        }
    };

    const handleDeleteSignature = async (sig) => {
        if (!window.confirm("Are you sure you want to delete this signature? This cannot be undone.")) return;

        try {
            const response = await fetch(
                `/api/efiling/files/${fileId}/signatures?signature_id=${sig.id}`,
                { method: "DELETE" }
            );
            const data = await response.json().catch(() => ({}));

            if (!response.ok) {
                throw new Error(data.error || "Failed to delete signature");
            }

            await loadSignatures();
            onSignatureDeleted && onSignatureDeleted(sig);
        } catch (error) {
            console.error("Error deleting signature:", error);
            toast({
                title: "Error",
                description: error.message || "Failed to delete signature",
                variant: "destructive",
            });
        }
    };

    const loadComments = async () => {
        try {
            const response = await fetch(`/api/efiling/files/${fileId}/comments`);
            if (response.ok) {
                const data = await response.json();
                setComments(data);
            }
        } catch (error) {
            console.error('Error loading comments:', error);
        }
    };

    const loadUserSignatures = async () => {
        if (!efilingUserId) return;
        try {
            const response = await fetch(`/api/efiling/signatures/manage?userId=${efilingUserId}`);
            if (response.ok) {
                const data = await response.json();
                setUserSignatures(data.signatures || []);
                // Find active signature
                const active = data.signatures?.find(sig => sig.is_active);
                setActiveSignature(active || null);
            }
        } catch (error) {
            console.error('Error loading user signatures:', error);
        }
    };


    // Register Google email

    // Add signature to document
    const addSignatureToDocument = async (signatureData) => {
        if (isFileClosed || isFileDiscarded) {
            toast({
                title: "Error",
                description: "Cannot sign a closed or Discarded file.",
                variant: "destructive",
            });
            return;
        }
        try {
            const newSignature = {
                id: Date.now(),
                user_id: session?.user?.id,
                user_name: session?.user?.name,
                user_role: actualUserRole || userRole || 'Unknown',
                type: signatureData.type,
                content: signatureData.content,
                position: signatureData.position,
                font: signatureData.font || signatureFont,
                color: signatureData.color || signatureColor,
                timestamp: new Date().toISOString(),
                file_id: fileId
            };

            const response = await fetch(`/api/efiling/files/${fileId}/signatures`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(newSignature)
            });

            if (response.ok) {
                await loadSignatures();
                onSignatureAdded && onSignatureAdded(newSignature);
                setShowSignatureModal(false); // Close signature modal after successful application
                setShowAuthModal(false); // Ensure auth modal is also closed
                toast({
                    title: "Signature Added",
                    description: "Your signature has been added to the document.",
                });
            } else {
                throw new Error('Failed to add signature');
            }
        } catch (error) {
            toast({
                title: "Error",
                description: "Failed to add signature. Please try again.",
                variant: "destructive",
            });
        }
    };

// Add comment to document
const addCommentToDocument = async () => {
    if (isFileClosed || isFileDiscarded) {
            toast({
                title: "Error",
                description: "Cannot add comments to a closed or Discarded file.",
                variant: "destructive",
            });
            return;
        }
    try {
        const payload = {
            user_id: session?.user?.id,
            user_name: session?.user?.name,
            user_role: actualUserRole || userRole || 'Unknown',
            text: commentText,
            timestamp: new Date().toISOString(),
            file_id: fileId
        };

        const response = await fetch(`/api/efiling/files/${fileId}/comments`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        if (response.ok) {
            // Retrieve the full saved comment row returned from PostgreSQL
            const savedComment = await response.json(); 

            // Fallback to local structure with DB id if API returns direct object or wrapped object
            const commentToAdd = savedComment.id ? savedComment : { ...payload, id: savedComment.comment_id || savedComment.id };

            setComments(prev => [...prev, commentToAdd]);
            onCommentAdded && onCommentAdded(commentToAdd);
            setCommentText("");
            setShowCommentModal(false);
            toast({
                title: "Comment Added",
                description: "Your comment has been added to the document.",
            });
        } else {
            throw new Error('Failed to add comment');
        }
    } catch (error) {
        toast({
            title: "Error",
            description: "Failed to add comment. Please try again.",
            variant: "destructive",
        });
    }
};

    // Handle signature creation
    const handleCreateSignature = (signatureData) => {
        if (isFileClosed || isFileDiscarded) {
            toast({
                title: "Error",
                description: "Cannot sign a closed or Discarded file.",
                variant: "destructive",
            });
            return;
        }
        setPendingAction('addSignature');
        setPendingSignatureData(signatureData);
        setShowSignatureModal(false); // Close signature creation modal before showing auth modal
        setShowAuthModal(true);
    };

    // Handle using saved signature
    const handleUseSavedSignature = () => {
        if (!activeSignature) return;

        const signatureData = {
            type: activeSignature.signature_type === 'drawn' || activeSignature.signature_type === 'scanned' ? 'image' : 'text',
            content: activeSignature.file_url || activeSignature.signature_data || activeSignature.signature_text,
            position: { x: 100, y: 100 },
            font: activeSignature.signature_font || signatureFont,
            color: activeSignature.signature_color || signatureColor,
            signatureId: activeSignature.id
        };

        setPendingAction('addSignature');
        setPendingSignatureData(signatureData);
        setShowAuthModal(true);
    };

    // Handle drawn signature
    const handleDrawnSignature = async () => {
        if (!sigCanvasRef.current) {
            toast({
                title: "Canvas Error",
                description: "Drawing canvas is not available. Please try again.",
                variant: "destructive",
            });
            return;
        }

        try {
            if (!efilingUserId) {
                toast({
                    title: "Unable to save",
                    description: "Your e-filing profile is not available. Please refresh and try again.",
                    variant: "destructive",
                });
                return;
            }
            // Check if canvas has content by getting image data
            const sourceCanvas = sigCanvasRef.current.getCanvas();
            if (!sourceCanvas) {
                toast({
                    title: "Canvas Error",
                    description: "Canvas element not found. Please try again.",
                    variant: "destructive",
                });
                return;
            }

            const sourceCtx = sourceCanvas.getContext('2d');
            const sourceImageData = sourceCtx.getImageData(0, 0, sourceCanvas.width, sourceCanvas.height);
            const hasContent = sourceImageData.data.some(channel => channel !== 0);

            if (!hasContent) {
                toast({
                    title: "No Signature",
                    description: "Please draw a signature first.",
                    variant: "destructive",
                });
                return;
            }

            // Convert to PNG with selected color
            // Create a new canvas to apply color
            const tempCanvas = document.createElement('canvas');
            tempCanvas.width = sourceCanvas.width;
            tempCanvas.height = sourceCanvas.height;
            const tempCtx = tempCanvas.getContext('2d');
            tempCtx.putImageData(sourceImageData, 0, 0);

            // Apply color filter
            const colorMap = {
                'black': { r: 0, g: 0, b: 0 },
                'blue': { r: 0, g: 0, b: 255 },
                'red': { r: 255, g: 0, b: 0 },
                'green': { r: 34, g: 197, b: 94 }
            };
            const targetColor = colorMap[signatureColor] || colorMap['black'];

            const imgData = tempCtx.getImageData(0, 0, tempCanvas.width, tempCanvas.height);
            const data = imgData.data;
            for (let i = 0; i < data.length; i += 4) {
                if (data[i + 3] > 0) { // If pixel is not transparent
                    data[i] = targetColor.r;     // R
                    data[i + 1] = targetColor.g; // G
                    data[i + 2] = targetColor.b; // B
                }
            }
            tempCtx.putImageData(imgData, 0, 0);

            const dataURL = tempCanvas.toDataURL("image/png");

            // Save to file storage first
            const uploadResponse = await fetch('/api/efiling/signatures/upload', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    signatureData: dataURL,
                    userId: efilingUserId,
                    userName: session?.user?.name,
                    signatureType: 'drawn',
                    signatureColor: signatureColor
                }),
            });

            if (!uploadResponse.ok) {
                throw new Error('Failed to upload signature file');
            }

            const uploadResult = await uploadResponse.json();

            // Reload user signatures to reflect changes
            loadUserSignatures();

            // Now create the signature record
            handleCreateSignature({
                type: 'image',
                content: uploadResult.fileUrl, // Use the file URL instead of base64
                position: { x: 100, y: 100 },
                filePath: uploadResult.fileUrl,
                signatureId: uploadResult.signatureId,
                color: signatureColor
            });

            toast({
                title: "Signature Saved",
                description: "Your signature has been saved successfully.",
            });

        } catch (error) {
            console.error('Error processing signature:', error);
            toast({
                title: "Error",
                description: "Failed to process signature. Please try again.",
                variant: "destructive",
            });
        }
    };

    // Handle typed signature
    const handleTypedSignature = async () => {
        if (!signatureText.trim()) {
            toast({
                title: "No Signature Text",
                description: "Please enter signature text.",
                variant: "destructive",
            });
            return;
        }

        if (!efilingUserId) {
            toast({
                title: "Unable to save",
                description: "Your e-filing profile is not available. Please refresh and try again.",
                variant: "destructive",
            });
            return;
        }

        // Save typed signature to database
        try {
            const uploadResponse = await fetch('/api/efiling/signatures/upload', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    signatureText: signatureText,
                    signatureFont: signatureFont,
                    signatureColor: signatureColor,
                    userId: efilingUserId,
                    userName: session?.user?.name,
                    signatureType: 'typed'
                }),
            });

            if (!uploadResponse.ok) {
                throw new Error('Failed to upload signature');
            }

            const uploadResult = await uploadResponse.json();
            loadUserSignatures();

            handleCreateSignature({
                type: 'text',
                content: signatureText,
                font: signatureFont,
                color: signatureColor,
                position: { x: 100, y: 100 },
                signatureId: uploadResult.signatureId
            });
        } catch (error) {
            console.error('Error saving typed signature:', error);
            toast({
                title: "Error",
                description: "Failed to save signature. Please try again.",
                variant: "destructive",
            });
        }
    };

    // Handle signature management (activate/deactivate)
    const manageSignature = async (action, signatureId) => {
        if (!efilingUserId) {
            toast({
                title: "Unable to update signature",
                description: "Your e-filing profile is not available. Please refresh and try again.",
                variant: "destructive",
            });
            return;
        }
        try {
            const response = await fetch('/api/efiling/signatures/manage', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    action,
                    signatureId,
                    userId: efilingUserId
                }),
            });

            const result = await response.json();

            if (response.ok) {
                loadUserSignatures(); // Reload signatures
                toast({
                    title: "Success",
                    description: result.message,
                });
            } else {
                throw new Error(result.error);
            }
        } catch (error) {
            console.error('Error managing signature:', error);
            toast({
                title: "Error",
                description: error.message || "Failed to manage signature.",
                variant: "destructive",
            });
        }
    };

    // Handle scanned signature
    const handleScannedSignature = () => {
        if (!scannedSignatureFile) {
            toast({
                title: "No Scanned Signature",
                description: "Please upload a scanned signature image.",
                variant: "destructive",
            });
            return;
        }
        handleCreateSignature({
            type: 'image',
            content: scannedSignatureFile,
            position: { x: 100, y: 100 }
        });
    };

    // Handle file upload for scanned signature
    const handleFileUpload = (event) => {
        const file = event.target.files[0];
        if (file) {
            // Validate file size (5MB max for signature images)
            if (file.size > 5 * 1024 * 1024) {
                toast({
                    title: "Invalid File",
                    description: "File size exceeds limit. Maximum allowed: 5MB",
                    variant: "destructive",
                });
                event.target.value = ''; // Clear the input
                return;
            }

            if (file.type.startsWith('image/')) {
                const reader = new FileReader();
                reader.onload = (e) => {
                    setScannedSignatureFile(e.target.result);
                };
                reader.readAsDataURL(file);
            } else {
                toast({
                    title: "Invalid File",
                    description: "Please upload an image file (PNG, JPG, etc.).",
                    variant: "destructive",
                });
            }
        }
    };

    // Handle comment creation
    const handleAddComment = async () => {
        if (!commentHtmlToPlainText(commentText)) {
            toast({
                title: "No Comment",
                description: "Please enter a comment.",
                variant: "destructive",
            });
            return;
        }
        // Comments don't require authentication - only e-signatures do
        await addCommentToDocument();
    };

 





    const getSignatureImageUrl = (content) => {
        if (!content) return null;
        if (content.startsWith('data:image/')) return content;

        let path = content;
        if (path.startsWith('http')) {
            try {
                const url = new URL(path);
                path = url.pathname;
            } catch (e) {
                console.error('URL parse error', e);
            }
        }
        if (path.startsWith('/uploads/')) {
            path = path.replace('/uploads/', '/api/uploads/');
        } else if (!path.startsWith('/api/')) {
            path = `/api/uploads${path.startsWith('/') ? '' : '/'}${path}`;
        }
        return path;
    };

    const timelineEntries = buildSignatureCommentTimeline(signatures, comments);

    const renderSignatureImage = (signature) => {
        const imageUrl = signature.type === 'image' || (signature.type && signature.type.toLowerCase().includes('image'))
            ? getSignatureImageUrl(signature.content)
            : null;

        return (
            <div className="w-24 h-14 border rounded bg-white flex items-center justify-center flex-shrink-0 px-1">
                {signature.type === 'text' ? (
                    <span
                        className="text-base font-bold"
                        style={{
                            fontFamily: signature.font || signatureFont,
                            color: signature.color === 'blue' ? '#2563eb' :
                                signature.color === 'red' ? '#dc2626' :
                                    signature.color === 'green' ? '#16a34a' : '#000000'
                        }}
                    >
                        {signature.content}
                    </span>
                ) : imageUrl ? (
                    <img
                        src={imageUrl}
                        alt="Signature"
                        className="max-h-12 max-w-[88px] w-auto h-auto object-contain"
                        loading="lazy"
                        onError={(e) => {
                            const img = e.target;
                            const currentSrc = img.src;
                            if (img.dataset.retryStatus === 'failed') return;
                            if (!img.dataset.triedPathSwap) {
                                img.dataset.triedPathSwap = 'true';
                                if (currentSrc.includes('/api/uploads/')) {
                                    img.src = currentSrc.replace('/api/uploads/', '/uploads/');
                                    return;
                                }
                                if (currentSrc.includes('/uploads/') && !currentSrc.includes('/api/')) {
                                    img.src = currentSrc.replace('/uploads/', '/api/uploads/');
                                    return;
                                }
                            }
                            if (!img.dataset.triedRaw && signature.content) {
                                img.dataset.triedRaw = 'true';
                                img.src = signature.content;
                                return;
                            }
                            img.dataset.retryStatus = 'failed';
                            img.style.display = 'none';
                        }}
                    />
                ) : (
                    <span className="text-xs text-gray-400">No image</span>
                )}
            </div>
        );
    };

    const renderCommentBody = (comment) => (
        editingCommentId === comment.id ? (
            <div className="space-y-2">
                <CommentRichTextEditor
                    value={editCommentText}
                    onChange={setEditCommentText}
                    placeholder="Edit your comment..."
                    minHeight={100}
                />
                <div className="flex gap-2">
                    <Button
                        size="sm"
                        onClick={() => {
                            if (!commentHtmlToPlainText(editCommentText)) {
                                toast({
                                    title: "No Comment",
                                    description: "Please enter a comment.",
                                    variant: "destructive",
                                });
                                return;
                            }
                            handleEditComment(comment.id);
                        }}
                    >
                        Save
                    </Button>
                    <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                            setEditingCommentId(null);
                            setEditCommentText("");
                        }}
                    >
                        Cancel
                    </Button>
                </div>
            </div>
        ) : (
            <CommentHtmlDisplay html={comment.text} className="text-sm text-gray-700" />
        )
    );

    const renderCommentActions = (comment) => (
        canEditComment(comment) && editingCommentId !== comment.id ? (
            <div className="flex gap-1 ml-2">
                <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                        setEditingCommentId(comment.id);
                        setEditCommentText(comment.text);
                    }}
                >
                    <Edit className="w-3 h-3" />
                </Button>
                <Button size="sm" variant="ghost" onClick={() => handleDeleteComment(comment.id)}>
                    <Trash2 className="w-3 h-3" />
                </Button>
            </div>
        ) : null
    );

    const renderTimelineEntry = (entry) => {
        const { signature, comment } = entry;

        if (signature) {
            return (
                <div key={entry.key} className="p-3 bg-gray-50 rounded-lg border-l-4 border-blue-500">
                    <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-3 min-w-0">
                            {renderSignatureImage(signature)}
                            <div className="min-w-0">
                                <div className="font-medium">{signature.user_name}</div>
                                {signature.source_label ? (
                                        <span className="text-[11px] px-1.5 py-0.5 rounded bg-purple-50 text-purple-700 border border-purple-200">
                                            {signature.source_label}
                                        </span>
                                    ) : null}
                                <div className="text-sm text-gray-500">
                                    {new Date(signature.timestamp).toLocaleString()}
                                </div>
                            </div>
                        </div>
                            {!viewOnly && signature.can_delete && (
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    className="text-red-600 hover:text-red-700 hover:bg-red-50 flex-shrink-0"
                                    title="Delete signature"
                                    onClick={() => handleDeleteSignature(signature)}
                                >
                                    <Trash2 className="w-4 h-4" />
                                </Button>
                            )}
                    </div>
                    {comment ? (
                        <div className="mt-3 pt-2 border-t border-gray-200">
                            {comment.edited && (
                                <span className="text-xs text-gray-400 mb-1 block">(edited)</span>
                            )}
                            <div className="flex items-start justify-between gap-2">
                                <div className="flex-1 min-w-0">{renderCommentBody(comment)}</div>
                                {renderCommentActions(comment)}
                            </div>
                        </div>
                    ) : null}
                </div>
            );
        }

        if (comment) {
            return (
                <div key={entry.key} className="border-l-4 border-blue-500 pl-4 py-2">
                    <div className="flex items-start justify-between gap-2">
                        <div className="flex-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mb-2">
                                <span className="font-medium">{comment.user_name}</span>
                                {comment.source_label ? (
                                    <span className="text-[11px] px-1.5 py-0.5 rounded bg-purple-50 text-purple-700 border border-purple-200">
                                        {comment.source_label}
                                    </span>
                                ) : null}
                                {comment.user_role ? (
                                    <>
                                        <span className="text-sm text-gray-500">•</span>
                                        <span className="text-sm text-gray-500">{comment.user_role}</span>
                                    </>
                                ) : null}
                                <span className="text-sm text-gray-500">•</span>
                                <span className="text-sm text-gray-500">
                                    {new Date(comment.timestamp).toLocaleString()}
                                </span>
                                {comment.edited && (
                                    <span className="text-xs text-gray-400">(edited)</span>
                                )}
                            </div>
                            {renderCommentBody(comment)}
                        </div>
                        {renderCommentActions(comment)}
                    </div>
                </div>
            );
        }

        return null;
    };

    return (
        <div className="space-y-6">
            {/* Signature and Comment Controls - Hide in viewOnly mode */}
            {!viewOnly && (
                <div className={`grid gap-3 ${hasUserSigned ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'}`}>
                    {!hasUserSigned && canEditDocument && (
                        <Button
                            onClick={() => {
                                if (isFileClosed || isFileDiscarded) {
                                    toast({
                                        title: "File Closed",
                                        description: "This file is either closed or Discarded. Signatures cannot be added.",
                                        variant: "destructive",
                                    });
                                    return;
                                }
                                if (userSignatures.length === 0) {
                                    toast({
                                        title: "No Signature Found",
                                        description: "Please create your e-signature first. You can create it from your profile settings or create one now.",
                                        variant: "destructive",
                                    });
                                    setShowSignatureModal(true);
                                } else {
                                    setShowSignatureModal(true);
                                }
                            }}
                            className="flex items-center justify-center gap-2 w-full"
                            data-signature-button
                        >
                            <Pen className="w-4 h-4" />
                            E-Signature
                        </Button>
                    )}
                    {canEditDocument && (
                        <Button
                            onClick={() => {
                                if (isFileClosed || isFileDiscarded) {
                                    toast({
                                        title: "File Closed",
                                        description: "This file is either closed or Discarded. Comments cannot be added.",
                                        variant: "destructive",
                                    });
                                    return;
                                }
                                setShowCommentModal(true);
                            }}
                            variant="outline"
                            className="flex items-center justify-center gap-2 w-full"
                            data-comment-button
                        >
                            <MessageSquare className="w-4 h-4" />
                            Add Comment
                        </Button>
                    )}
                </div>
            )}

            {/* Signatures & Comments (merged timeline) */}
            {timelineEntries.length > 0 && (
                viewOnly ? (
                    <div className="space-y-3">
                        {timelineEntries.map(renderTimelineEntry)}
                    </div>
                ) : (
                    <Card>
                        <CardHeader>
                            <CardTitle className="flex items-center gap-2">
                                <Shield className="w-5 h-5" />
                                Document Signature and Comments ({timelineEntries.length})
                            </CardTitle>
                        </CardHeader>
                        <CardContent>
                            <div className="space-y-4">
                                {timelineEntries.map(renderTimelineEntry)}
                            </div>
                        </CardContent>
                    </Card>
                )
            )}

            {/* Signature Selection/Creation Modal */}
            {showSignatureModal && (
                <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
                    <Card className="w-full max-w-4xl max-h-[90vh] overflow-y-auto">
                        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
                            <CardTitle>Add E-Signature</CardTitle>
                            <Button variant="ghost" size="sm" onClick={() => {
                                setShowSignatureModal(false);
                                setActiveSignatureTab("draw");
                            }}>
                                <X className="w-4 h-4" />
                            </Button>
                        </CardHeader>
                        <CardContent className="space-y-6">
                            {/* Show saved signature if available */}
                            {activeSignature && (() => {
                                // Helper function to get the correct image URL for saved signatures
                                // Use the same logic as profile page - convert /uploads/ to /api/uploads/
                                const getSavedSignatureImageUrl = (content) => {
                                    if (!content) return null;
                                    // If it's a base64 data URL, return as is
                                    if (content.startsWith('data:image/')) {
                                        return content;
                                    }

                                    let path = content;

                                    // If it's already a full URL with /api/uploads/, extract path
                                    if (path.startsWith('http://') || path.startsWith('https://')) {
                                        try {
                                            const url = new URL(path);
                                            path = url.pathname;
                                        } catch (e) {
                                            console.error('URL parse error', e);
                                        }
                                    }

                                    // Preserve original format - no conversion needed

                                    // Use same logic as profile page for relative paths
                                    if (path.startsWith('/api/')) {
                                        return path; // Already correct
                                    }
                                    if (path.startsWith('/uploads/')) {
                                        return path.replace('/uploads/', '/api/uploads/');
                                    }
                                    // Otherwise, assume it's a relative path and prepend /api/uploads/
                                    return `/api/uploads${path.startsWith('/') ? '' : '/'}${path}`;
                                };

                                // For image signatures, prefer file_url but fallback to signature_data (base64)
                                // signature_data is more reliable as it's embedded data
                                let signatureImageUrl = null;
                                if (activeSignature.signature_type !== 'typed') {
                                    // If signature_data exists and is a base64 data URL, use it directly (most reliable)
                                    if (activeSignature.signature_data && activeSignature.signature_data.startsWith('data:image/')) {
                                        signatureImageUrl = activeSignature.signature_data;
                                    } else if (activeSignature.file_url) {
                                        // Otherwise try file_url
                                        signatureImageUrl = getSavedSignatureImageUrl(activeSignature.file_url);
                                    } else if (activeSignature.signature_data) {
                                        // Last resort: try signature_data even if not base64
                                        signatureImageUrl = getSavedSignatureImageUrl(activeSignature.signature_data);
                                    }
                                }

                                // Debug: log the URL being used
                                if (signatureImageUrl && activeSignature.signature_type !== 'typed') {
                                    console.log('[Signature Debug] Original file_url:', activeSignature.file_url);
                                    console.log('[Signature Debug] Original signature_data type:', activeSignature.signature_data ? (activeSignature.signature_data.startsWith('data:') ? 'base64' : 'other') : 'null');
                                    console.log('[Signature Debug] Using:', activeSignature.signature_data && activeSignature.signature_data.startsWith('data:image/') ? 'base64 data URL' : 'file URL');
                                    console.log('[Signature Debug] Constructed URL:', signatureImageUrl.substring(0, 100) + (signatureImageUrl.length > 100 ? '...' : ''));
                                }

                                return (
                                    <div className="border rounded-lg p-4 bg-gray-50">
                                        <Label className="text-sm font-medium mb-2 block">Your Saved Signature</Label>
                                        <div className="flex items-center gap-4">
                                            <div className="border rounded bg-white p-2 flex items-center justify-center" style={{ minWidth: '200px', minHeight: '80px' }}>
                                                {activeSignature.signature_type === 'typed' ? (
                                                    <span
                                                        className="text-2xl font-bold"
                                                        style={{
                                                            fontFamily: activeSignature.signature_font || signatureFont,
                                                            color: activeSignature.signature_color || signatureColor
                                                        }}
                                                    >
                                                        {activeSignature.signature_text || signatureText}
                                                    </span>
                                                ) : signatureImageUrl ? (
                                                    <img
                                                        src={signatureImageUrl}
                                                        alt="Signature"
                                                        className="max-h-16 max-w-48 object-contain"
                                                        onLoad={(e) => {
                                                            // Image loaded successfully, mark it and remove any error messages
                                                            const img = e.target;
                                                            img.dataset.loaded = 'true';
                                                            img.style.display = ''; // Make sure image is visible
                                                            // Remove any error messages
                                                            const parent = img.parentElement;
                                                            if (parent) {
                                                                const errorDiv = parent.querySelector('.signature-error');
                                                                if (errorDiv) {
                                                                    errorDiv.remove();
                                                                }
                                                            }
                                                        }}
                                                        onError={async (e) => {
                                                            const img = e.target;
                                                            const originalSrc = img.src;

                                                            // Check if image actually loaded (sometimes onError fires even on success)
                                                            if (img.dataset.loaded === 'true') {
                                                                return; // Image actually loaded, ignore error
                                                            }

                                                            // Count retry attempts
                                                            const retryCount = parseInt(img.dataset.retryCount || '0');

                                                            // If we've tried all fallbacks, show error
                                                            if (retryCount >= 3) {
                                                                img.style.display = 'none';
                                                                const parent = img.parentElement;
                                                                if (parent && !parent.querySelector('.signature-error')) {
                                                                    const errorDiv = document.createElement('div');
                                                                    errorDiv.className = 'signature-error text-xs text-gray-400 text-center';
                                                                    errorDiv.textContent = 'Image not found';
                                                                    parent.appendChild(errorDiv);
                                                                }
                                                                return;
                                                            }

                                                            img.dataset.retryCount = String(retryCount + 1);

                                                            // Try fallback strategies
                                                            let newSrc = null;

                                                            if (retryCount === 0 && originalSrc.includes('/api/uploads/')) {
                                                                // First retry: try direct /uploads/ path
                                                                newSrc = originalSrc.replace('/api/uploads/', '/uploads/');
                                                                console.log('[Signature Image] Trying direct path fallback:', newSrc);
                                                            } else if (retryCount === 1 && originalSrc.includes('/uploads/') && !originalSrc.includes('/api/')) {
                                                                // Second retry: try /api/uploads/ path
                                                                newSrc = originalSrc.replace('/uploads/', '/api/uploads/');
                                                                console.log('[Signature Image] Trying API route fallback:', newSrc);
                                                            } else if (retryCount === 2) {
                                                                // Final fallback: try using signature_data (base64) if available
                                                                if (activeSignature.signature_data && activeSignature.signature_data.startsWith('data:image/')) {
                                                                    newSrc = activeSignature.signature_data;
                                                                    console.log('[Signature Image] Trying base64 data URL fallback');
                                                                } else if (!originalSrc.match(/\.(jpg|jpeg)$/i)) {
                                                                    // If no extension issue, try the other path format
                                                                    if (originalSrc.includes('/api/uploads/')) {
                                                                        newSrc = originalSrc.replace('/api/uploads/', '/uploads/');
                                                                    } else if (originalSrc.includes('/uploads/')) {
                                                                        newSrc = originalSrc.replace('/uploads/', '/api/uploads/');
                                                                    }
                                                                }
                                                            }

                                                            if (newSrc) {
                                                                img.src = newSrc;
                                                            } else {
                                                                // No more fallbacks, show error
                                                                img.style.display = 'none';
                                                                const parent = img.parentElement;
                                                                if (parent && !parent.querySelector('.signature-error')) {
                                                                    const errorDiv = document.createElement('div');
                                                                    errorDiv.className = 'signature-error text-xs text-gray-400 text-center';
                                                                    errorDiv.textContent = 'Image not found';
                                                                    parent.appendChild(errorDiv);
                                                                }
                                                            }
                                                        }}
                                                    />
                                                ) : (
                                                    <span className="text-xs text-gray-400">No image available</span>
                                                )}
                                            </div>
                                            <div className="flex-1">
                                                <p className="text-sm text-gray-600 mb-2">
                                                    Use your saved signature to sign this document. You'll only need to verify your identity.
                                                </p>
                                                <div className="flex gap-2">
                                                    <Button
                                                        onClick={handleUseSavedSignature}
                                                        className="bg-blue-600 hover:bg-blue-700"
                                                    >
                                                        Use This Signature
                                                    </Button>
                                                    <Button
                                                        variant="outline"
                                                        onClick={() => setActiveSignature(null)}
                                                    >
                                                        Create New Signature
                                                    </Button>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                );
                            })()}

                            {!activeSignature && (
                                <>
                                    {/* Signature Type Tabs */}
                                    <div className="flex space-x-2 border-b">
                                        <Button
                                            variant={activeSignatureTab === "draw" ? "default" : "ghost"}
                                            onClick={() => setActiveSignatureTab("draw")}
                                            className="flex items-center gap-2"
                                        >
                                            <Pen className="w-4 h-4" />
                                            Draw Signature
                                        </Button>
                                        <Button
                                            variant={activeSignatureTab === "type" ? "default" : "ghost"}
                                            onClick={() => setActiveSignatureTab("type")}
                                            className="flex items-center gap-2"
                                        >
                                            <User className="w-4 h-4" />
                                            Type Signature
                                        </Button>
                                        <Button
                                            variant={activeSignatureTab === "scan" ? "default" : "ghost"}
                                            onClick={() => setActiveSignatureTab("scan")}
                                            className="flex items-center gap-2"
                                        >
                                            <Shield className="w-4 h-4" />
                                            Upload Scanned
                                        </Button>
                                    </div>

                                    {/* Draw Signature Tab */}
                                    {activeSignatureTab === "draw" && (
                                        <div className="space-y-4">
                                            <div>
                                                <Label>Signature Color</Label>
                                                <div className="flex gap-2 mt-2">
                                                    {['black', 'blue', 'red', 'green'].map((color) => (
                                                        <Button
                                                            key={color}
                                                            type="button"
                                                            variant={signatureColor === color ? "default" : "outline"}
                                                            onClick={() => {
                                                                setSignatureColor(color);
                                                                if (sigCanvasRef.current) {
                                                                    sigCanvasRef.current.penColor = color;
                                                                }
                                                            }}
                                                            className="capitalize"
                                                            style={signatureColor === color ? {
                                                                backgroundColor: color === 'black' ? '#000' : color === 'blue' ? '#2563eb' : color === 'red' ? '#dc2626' : '#16a34a',
                                                                color: 'white'
                                                            } : {}}
                                                        >
                                                            {color}
                                                        </Button>
                                                    ))}
                                                </div>
                                            </div>
                                            <div className="border-2 border-dashed border-gray-300 rounded-lg p-4">
                                                <Label>Draw Your Signature</Label>
                                                <SignatureCanvas
                                                    ref={sigCanvasRef}
                                                    penColor={signatureColor}
                                                    canvasProps={{
                                                        width: 400,
                                                        height: 150,
                                                        className: "border rounded mx-auto mt-2"
                                                    }}
                                                />
                                                <div className="flex gap-2 justify-center mt-2">
                                                    <Button
                                                        variant="outline"
                                                        size="sm"
                                                        onClick={() => sigCanvasRef.current?.clear()}
                                                    >
                                                        Clear
                                                    </Button>
                                                </div>
                                            </div>
                                            <div className="flex justify-end">
                                                <Button
                                                    onClick={handleDrawnSignature}
                                                    className="bg-blue-600 hover:bg-blue-700"
                                                >
                                                    Save Drawn Signature
                                                </Button>
                                            </div>
                                        </div>
                                    )}

                                    {/* Type Signature Tab */}
                                    {activeSignatureTab === "type" && (
                                        <div className="space-y-4">
                                            <div>
                                                <Label htmlFor="signatureText">Signature Text</Label>
                                                <Input
                                                    id="signatureText"
                                                    value={signatureText}
                                                    onChange={(e) => setSignatureText(e.target.value)}
                                                    placeholder="Enter your signature text"
                                                    className="mt-1"
                                                />
                                            </div>
                                            <div>
                                                <Label htmlFor="signatureFont">Signature Font</Label>
                                                <select
                                                    id="signatureFont"
                                                    value={signatureFont}
                                                    onChange={(e) => setSignatureFont(e.target.value)}
                                                    className="w-full p-2 border rounded-md mt-1"
                                                >
                                                    {signatureFonts.map((font) => (
                                                        <option key={font.value} value={font.value}>
                                                            {font.label}
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>
                                            <div>
                                                <Label>Signature Color</Label>
                                                <div className="flex gap-2 mt-2">
                                                    {['black', 'blue', 'red', 'green'].map((color) => (
                                                        <Button
                                                            key={color}
                                                            type="button"
                                                            variant={signatureColor === color ? "default" : "outline"}
                                                            onClick={() => setSignatureColor(color)}
                                                            className="capitalize"
                                                            style={signatureColor === color ? {
                                                                backgroundColor: color === 'black' ? '#000' : color === 'blue' ? '#2563eb' : color === 'red' ? '#dc2626' : '#16a34a',
                                                                color: 'white'
                                                            } : {}}
                                                        >
                                                            {color}
                                                        </Button>
                                                    ))}
                                                </div>
                                            </div>
                                            {signatureText && (
                                                <div className="text-center p-4 border rounded-lg">
                                                    <Label>Preview:</Label>
                                                    <div
                                                        className="text-3xl font-bold mt-2"
                                                        style={{
                                                            fontFamily: signatureFont,
                                                            color: signatureColor === 'black' ? '#000' :
                                                                signatureColor === 'blue' ? '#2563eb' :
                                                                    signatureColor === 'red' ? '#dc2626' : '#16a34a'
                                                        }}
                                                    >
                                                        {signatureText}
                                                    </div>
                                                </div>
                                            )}
                                            <div className="flex justify-end">
                                                <Button onClick={handleTypedSignature} disabled={!signatureText.trim()}>
                                                    Save Typed Signature
                                                </Button>
                                            </div>
                                        </div>
                                    )}

                                    {/* Upload Scanned Signature Tab */}
                                    {activeSignatureTab === "scan" && (
                                        <div className="space-y-4">
                                            <div>
                                                <Label htmlFor="scannedSignature">Upload Scanned Signature</Label>
                                                <Input
                                                    id="scannedSignature"
                                                    type="file"
                                                    accept="image/*"
                                                    onChange={handleFileUpload}
                                                    className="mt-1"
                                                />
                                            </div>
                                            {scannedSignatureFile && (
                                                <div className="text-center">
                                                    <Label>Preview:</Label>
                                                    <img
                                                        src={scannedSignatureFile}
                                                        alt="Scanned signature"
                                                        className="mx-auto mt-2 border rounded max-w-xs"
                                                    />
                                                </div>
                                            )}
                                            <div className="flex justify-end">
                                                <Button onClick={handleScannedSignature} disabled={!scannedSignatureFile}>
                                                    Save Scanned Signature
                                                </Button>
                                            </div>
                                        </div>
                                    )}
                                </>
                            )}
                        </CardContent>
                    </Card>
                </div>
            )}

            {/* Comment Creation Modal */}
            {showCommentModal && (
                <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
                    <Card className="w-full max-w-md">
                        <CardHeader>
                            <CardTitle>Add Comment</CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-4">
                            <div>
                                <Label htmlFor="commentText">Comment</Label>
                                <CommentRichTextEditor
                                    value={commentText}
                                    onChange={setCommentText}
                                    placeholder="Enter your comment..."
                                    minHeight={180}
                                />
                            </div>
                            <div className="flex justify-end gap-2">
                                <Button variant="outline" onClick={() => setShowCommentModal(false)}>
                                    Cancel
                                </Button>
                                <Button onClick={handleAddComment}>
                                    Add Comment
                                </Button>
                            </div>
                        </CardContent>
                    </Card>
                </div>
            )}

            {/* Authentication Modal */}
            <OTPVerificationModal
                show={showAuthModal}
                onClose={() => {
                    setShowAuthModal(false);
                }}
                onVerify={async () => {
                    setShowAuthModal(false);
                    // Execute the pending action - Only for signatures, not comments
                    if (pendingAction === 'addSignature' && pendingSignatureData) {
                        await addSignatureToDocument(pendingSignatureData);
                    }
                }}
                efilingUserId={efilingUserId}
            />

            {/* Signature Manager Modal */}
            {showSignatureManager && (
                <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
                    <Card className="w-full max-w-2xl max-h-[90vh] overflow-y-auto">
                        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
                            <CardTitle>Manage Your Signatures</CardTitle>
                            <Button variant="ghost" size="sm" onClick={() => setShowSignatureManager(false)}>
                                <X className="w-4 h-4" />
                            </Button>
                        </CardHeader>
                        <CardContent className="space-y-4">
                            <div className="text-sm text-gray-600 mb-4">
                                You can have up to 3 signatures (one for each type). Only one signature can be active at a time.
                            </div>

                            {userSignatures.length === 0 ? (
                                <div className="text-center py-8 text-gray-500">
                                    No signatures created yet. Create your first signature using &quot;Add E-Signature&quot; button.
                                </div>
                            ) : (
                                <div className="space-y-4">
                                    {userSignatures.map((sig) => (
                                        <div key={sig.id} className="border rounded-lg p-4">
                                            <div className="flex items-center justify-between">
                                                <div className="flex items-center gap-3">
                                                    <div className="flex flex-col">
                                                        <div className="font-medium capitalize">
                                                            {sig.signature_type} Signature
                                                        </div>
                                                        <div className="text-sm text-gray-500">
                                                            Created: {new Date(sig.created_at).toLocaleDateString()}
                                                        </div>
                                                        <div className="flex items-center gap-2 mt-1">
                                                            {sig.is_active ? (
                                                                <div className="flex items-center gap-1 text-green-600">
                                                                    <CheckCircle className="w-4 h-4" />
                                                                    <span className="text-sm font-medium">Active</span>
                                                                </div>
                                                            ) : (
                                                                <div className="flex items-center gap-1 text-gray-500">
                                                                    <AlertCircle className="w-4 h-4" />
                                                                    <span className="text-sm">Inactive</span>
                                                                </div>
                                                            )}
                                                        </div>
                                                    </div>
                                                </div>
                                                <div className="flex gap-2">
                                                    {sig.is_active ? (
                                                        <Button
                                                            size="sm"
                                                            variant="outline"
                                                            onClick={() => manageSignature('deactivate', sig.id)}
                                                        >
                                                            <EyeOff className="w-4 h-4 mr-1" />
                                                            Deactivate
                                                        </Button>
                                                    ) : (
                                                        <Button
                                                            size="sm"
                                                            onClick={() => manageSignature('activate', sig.id)}
                                                        >
                                                            <Eye className="w-4 h-4 mr-1" />
                                                            Activate
                                                        </Button>
                                                    )}
                                                    <Button
                                                        size="sm"
                                                        variant="destructive"
                                                        onClick={() => manageSignature('delete', sig.id)}
                                                    >
                                                        <Trash2 className="w-4 h-4 mr-1" />
                                                        Delete
                                                    </Button>
                                                </div>
                                            </div>
                                            {sig.file_url && (
                                                <div className="mt-3 p-2 bg-gray-50 rounded border">
                                                    <img
                                                        src={sig.file_url}
                                                        alt={`${sig.signature_type} signature`}
                                                        className="max-h-16 max-w-32 object-contain"
                                                    />
                                                </div>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </CardContent>
                    </Card>
                </div>
            )}

        </div>
    );
}

