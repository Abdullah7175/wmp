import { NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/db';
import { auth } from '@/auth';

const MAX_CHILDREN = 50;

// Same admin check used elsewhere in the efiling API (roles 1 and 2)
const isAdmin = (session) => [1, 2].includes(parseInt(session?.user?.role));

// GET - files that can still be merged (neither a parent nor a child of any merge)
export async function GET() {
    let client;
    try {
        const session = await auth();
        if (!session?.user?.id) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }
        if (!isAdmin(session)) {
            return NextResponse.json({ error: 'Access denied' }, { status: 403 });
        }

        client = await connectToDatabase();
        const result = await client.query(
            `SELECT f.id, f.file_number, f.subject, f.created_at
             FROM efiling_files f
             WHERE NOT EXISTS (
                 SELECT 1 FROM efiling_file_merges m
                 WHERE m.parent_file_id = f.id OR m.child_file_id = f.id
             )
             ORDER BY f.created_at DESC, f.id DESC`
        );

        return NextResponse.json({ files: result.rows });
    } catch (error) {
        console.error('Error loading mergeable files:', error);
        return NextResponse.json(
            { error: 'Failed to load files', details: error.message },
            { status: 500 }
        );
    } finally {
        if (client) await client.release();
    }
}

// POST - merge one or more child files into a parent file
export async function POST(request) {
    let client;
    let inTransaction = false;

    const fail = async (status, message) => {
        if (inTransaction) {
            try { await client.query('ROLLBACK'); } catch (_) {}
            inTransaction = false;
        }
        return NextResponse.json({ error: message }, { status });
    };

    try {
        const session = await auth();
        if (!session?.user?.id) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }
        if (!isAdmin(session)) {
            return NextResponse.json({ error: 'Access denied' }, { status: 403 });
        }

        const body = await request.json().catch(() => ({}));
        const parentId = Number.parseInt(body?.parent_file_id, 10);
        const childIds = [
            ...new Set(
                (Array.isArray(body?.child_file_ids) ? body.child_file_ids : [])
                    .map((v) => Number.parseInt(v, 10))
            ),
        ];

        if (!Number.isInteger(parentId) || parentId <= 0) {
            return NextResponse.json({ error: 'A parent file is required' }, { status: 400 });
        }
        if (childIds.length === 0 || childIds.some((id) => !Number.isInteger(id) || id <= 0)) {
            return NextResponse.json({ error: 'Select at least one valid child file' }, { status: 400 });
        }
        if (childIds.length > MAX_CHILDREN) {
            return NextResponse.json(
                { error: `You can merge at most ${MAX_CHILDREN} child files at a time` },
                { status: 400 }
            );
        }
        if (childIds.includes(parentId)) {
            return NextResponse.json(
                { error: 'The parent file cannot also be selected as a child file' },
                { status: 400 }
            );
        }

        client = await connectToDatabase();
        await client.query('BEGIN');
        inTransaction = true;

        const allIds = [parentId, ...childIds];

        // Lock every involved file (in id order, so two admins merging at the
        // same time cannot deadlock) - this serialises concurrent merges.
        const locked = await client.query(
            `SELECT id, file_number FROM efiling_files
             WHERE id = ANY($1::int[])
             ORDER BY id
             FOR UPDATE`,
            [allIds]
        );
        if (locked.rows.length !== allIds.length) {
            return await fail(404, 'One or more selected files no longer exist');
        }
        const numberById = new Map(locked.rows.map((r) => [r.id, r.file_number]));

        // None of the files may already be part of a merge (as parent or child)
        const existing = await client.query(
            `SELECT parent_file_id, child_file_id
             FROM efiling_file_merges
             WHERE parent_file_id = ANY($1::int[]) OR child_file_id = ANY($1::int[])`,
            [allIds]
        );
        if (existing.rows.length > 0) {
            const taken = new Set();
            existing.rows.forEach((r) => {
                if (allIds.includes(r.parent_file_id)) taken.add(r.parent_file_id);
                if (allIds.includes(r.child_file_id)) taken.add(r.child_file_id);
            });
            const names = [...taken].map((id) => numberById.get(id) || id).join(', ');
            return await fail(409, `Already part of a merge: ${names}. Refresh the page and try again.`);
        }

        const mergedByUserId = Number.parseInt(session.user.id, 10);
        for (let i = 0; i < childIds.length; i++) {
            await client.query(
                `INSERT INTO efiling_file_merges
                    (parent_file_id, child_file_id, seq_order, merged_by_user_id)
                 VALUES ($1, $2, $3, $4)`,
                [parentId, childIds[i], i + 1, Number.isNaN(mergedByUserId) ? null : mergedByUserId]
            );
        }

        await client.query('COMMIT');
        inTransaction = false;

        return NextResponse.json({
            success: true,
            parent: { id: parentId, file_number: numberById.get(parentId) },
            children: childIds.map((id) => ({ id, file_number: numberById.get(id) })),
        });
    } catch (error) {
        if (inTransaction) {
            try { await client.query('ROLLBACK'); } catch (_) {}
        }
        console.error('Error merging files:', error);
        return NextResponse.json(
            { error: 'Failed to merge files', details: error.message },
            { status: 500 }
        );
    } finally {
        if (client) await client.release();
    }
}
