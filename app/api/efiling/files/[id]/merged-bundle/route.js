import { NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/db';
import { requireAuth, checkFileAccess } from '@/lib/authMiddleware';

async function loadFileBundleData(client, fileId, fileNumber, role, label) {
    const [docRes, attRes, sigRes, comRes, wrRes] = await Promise.all([
        client.query(
            `SELECT id, page_number, page_title, page_content, page_type
             FROM efiling_document_pages
             WHERE file_id = $1 AND is_active = true
             ORDER BY page_number ASC`,
            [fileId]
        ),
        client.query(
            `SELECT id, file_id, file_name, attachment_name, file_size, file_type, file_url, uploaded_by, uploaded_at
             FROM efiling_file_attachments
             WHERE file_id = $1 AND is_active = true
             ORDER BY uploaded_at DESC`,
            [fileId]
        ),
        client.query(
            `SELECT s.*, COALESCE(s.user_designation, eu.designation) AS user_designation
             FROM efiling_document_signatures s
             LEFT JOIN users u ON s.user_id = u.id
             LEFT JOIN efiling_users eu ON u.id = eu.user_id AND eu.is_active = true
             WHERE s.file_id = $1 AND s.is_active = true
             ORDER BY s.timestamp ASC`,
            [fileId]
        ),
        client.query(
            `SELECT id, file_id, user_id, user_name, user_role, text, timestamp, edited, edited_at
             FROM efiling_document_comments
             WHERE file_id = $1 AND is_active = true
             ORDER BY timestamp ASC`,
            [fileId]
        ),
        client.query(
            `SELECT work_request_id FROM efiling_file_work_requests WHERE file_id = $1 ORDER BY seq_order ASC, id ASC`,
            [fileId]
        ),
    ]);

    const meta = { source_role: role, source_file_id: fileId, source_file_number: fileNumber, source_label: label };

    return {
        pages: docRes.rows.map((r) => ({
            id: `${role.toLowerCase()}-${fileId}-${r.id}`,
            raw_id: r.id,
            pageNumber: r.page_number,
            title: r.page_title,
            content: typeof r.page_content === 'string' ? JSON.parse(r.page_content) : (r.page_content || {}),
            type: r.page_type,
            ...meta,
        })),
        attachments: attRes.rows.map((a) => ({ ...a, ...meta })),
        signatures: sigRes.rows.map((s) => ({ ...s, ...meta })),
        comments: comRes.rows.map((c) => ({ ...c, ...meta })),
        work_request_ids: wrRes.rows.map((w) => Number(w.work_request_id)),
    };
}

export async function GET(request, { params }) {
    let client;
    try {
        const authResult = await requireAuth(request);
        if (authResult instanceof NextResponse) return authResult;
        const { user: sessionUser } = authResult;

        const { id } = await params;
        const parentId = Number.parseInt(id, 10);
        if (!Number.isInteger(parentId)) {
            return NextResponse.json({ error: 'Invalid file id' }, { status: 400 });
        }

        client = await connectToDatabase();
        const isAdmin = [1, 2].includes(Number.parseInt(sessionUser.role, 10));
        const hasAccess = await checkFileAccess(client, parentId, Number.parseInt(sessionUser.id, 10), isAdmin);
        if (!hasAccess) {
            return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
        }

        const parentRes = await client.query(`SELECT id, file_number FROM efiling_files WHERE id = $1`, [parentId]);
        if (parentRes.rows.length === 0) {
            return NextResponse.json({ error: 'File not found' }, { status: 404 });
        }
        const parentFile = parentRes.rows[0];

        const childrenRes = await client.query(
            `SELECT m.child_file_id AS id, cf.file_number, m.seq_order
             FROM efiling_file_merges m
             JOIN efiling_files cf ON cf.id = m.child_file_id
             WHERE m.parent_file_id = $1
             ORDER BY m.seq_order ASC`,
            [parentId]
        );

        const parentBundle = await loadFileBundleData(
            client,
            parentFile.id,
            parentFile.file_number,
            'PARENT',
            `PARENT FILE: ${parentFile.file_number}`
        );

        const childBundles = [];
        for (const child of childrenRes.rows) {
            const bundle = await loadFileBundleData(
                client,
                child.id,
                child.file_number,
                'CHILD',
                `CHILD FILE: ${child.file_number}`
            );
            childBundles.push({ id: child.id, file_number: child.file_number, seq_order: child.seq_order, ...bundle });
        }

        const allBundles = [parentBundle, ...childBundles];
        const merged_work_request_ids = [...new Set(allBundles.flatMap((b) => b.work_request_ids))];

        return NextResponse.json({
            parent_file_id: parentFile.id,
            parent_file_number: parentFile.file_number,
            children: childrenRes.rows,
            merged_work_request_ids,
            pages: allBundles.flatMap((b) => b.pages),
            attachments: allBundles.flatMap((b) => b.attachments),
            signatures: allBundles.flatMap((b) => b.signatures),
            comments: allBundles.flatMap((b) => b.comments),
        });
    } catch (error) {
        console.error('Merged bundle error:', error);
        return NextResponse.json({ error: 'Failed to load merged bundle' }, { status: 500 });
    } finally {
        if (client) await client.release();
    }
}