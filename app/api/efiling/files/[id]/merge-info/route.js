import { NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/db';
import { auth } from '@/auth';

// GET - merge status of a file: is it a parent, a child, or neither?
export async function GET(request, { params }) {
    let client;
    try {
        const session = await auth();
        if (!session?.user?.id) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const { id } = await params;
        const fileId = Number.parseInt(id, 10);
        if (!Number.isInteger(fileId)) {
            return NextResponse.json({ error: 'Invalid file id' }, { status: 400 });
        }

        client = await connectToDatabase();

        // Is this file a child of some parent?
        const asChild = await client.query(
            `SELECT m.parent_file_id AS id, pf.file_number
             FROM efiling_file_merges m
             JOIN efiling_files pf ON pf.id = m.parent_file_id
             WHERE m.child_file_id = $1`,
            [fileId]
        );

        // Is this file a parent of any children?
        const asParent = await client.query(
            `SELECT m.child_file_id AS id, cf.file_number, cf.subject, m.seq_order
             FROM efiling_file_merges m
             JOIN efiling_files cf ON cf.id = m.child_file_id
             WHERE m.parent_file_id = $1
             ORDER BY m.seq_order`,
            [fileId]
        );

        const role = asParent.rows.length > 0 ? 'PARENT' : asChild.rows.length > 0 ? 'CHILD' : null;

        return NextResponse.json({
            is_merged: role !== null,
            role,
            parent: asChild.rows[0] || null,
            children: asParent.rows,
        });
    } catch (error) {
        console.error('Error fetching merge info:', error);
        return NextResponse.json(
            { error: 'Failed to fetch merge info', details: error.message },
            { status: 500 }
        );
    } finally {
        if (client) await client.release();
    }
}
