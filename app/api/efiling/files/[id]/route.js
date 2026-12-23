import { NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/db';
import { requireAuth, checkFileAccess } from '@/lib/authMiddleware';

export async function GET(request, { params }) {
    let client;
    try {
        // SECURITY: Require authentication
        const authResult = await requireAuth(request);
        if (authResult instanceof NextResponse) {
            return authResult;
        }
        const { user: sessionUser } = authResult;

        const { id } = await params;
        client = await connectToDatabase();

        // SECURITY: IDOR Fix - Check file access
        const fileId = parseInt(id);
        const userId = parseInt(sessionUser.id);
        const isAdmin = [1, 2].includes(parseInt(sessionUser.role));
        
        const hasAccess = await checkFileAccess(client, fileId, userId, isAdmin);
        if (!hasAccess) {
            return NextResponse.json(
                { error: 'Forbidden - You do not have access to this file' },
                { status: 403 }
            ); 
        }

        // Check if SLA columns exist (check each column individually)
        let hasSlaDeadline = false;
        let hasSlaPaused = false;
        let hasSlaAccumulatedHours = false;
        let hasSlaPauseCount = false;
        try {
            const [slaDeadlineCheck, slaPausedCheck, slaAccumulatedHoursCheck, slaPauseCountCheck] = await Promise.all([
                client.query(`
                    SELECT EXISTS (
                        SELECT FROM information_schema.columns 
                        WHERE table_schema = 'public' 
                        AND table_name = 'efiling_files'
                        AND column_name = 'sla_deadline'
                    );
                `),
                client.query(`
                    SELECT EXISTS (
                        SELECT FROM information_schema.columns 
                        WHERE table_schema = 'public' 
                        AND table_name = 'efiling_files'
                        AND column_name = 'sla_paused'
                    );
                `),
                client.query(`
                    SELECT EXISTS (
                        SELECT FROM information_schema.columns 
                        WHERE table_schema = 'public' 
                        AND table_name = 'efiling_files'
                        AND column_name = 'sla_accumulated_hours'
                    );
                `),
                client.query(`
                    SELECT EXISTS (
                        SELECT FROM information_schema.columns 
                        WHERE table_schema = 'public' 
                        AND table_name = 'efiling_files'
                        AND column_name = 'sla_pause_count'
                    );
                `)
            ]); 
            hasSlaDeadline = slaDeadlineCheck.rows[0]?.exists || false;
            hasSlaPaused = slaPausedCheck.rows[0]?.exists || false;
            hasSlaAccumulatedHours = slaAccumulatedHoursCheck.rows[0]?.exists || false;
            hasSlaPauseCount = slaPauseCountCheck.rows[0]?.exists || false;
        } catch (checkError) {
            console.warn('Could not check for SLA columns:', checkError.message);
        }

        // Fetch file with detailed information including SLA data (conditionally)
        const result = await client.query(`
            SELECT 
                f.*,
                f.tso_recommendation_comment,
                f.tso_recommendation_timestamp,
                f.tso_flag,
                d.name AS department_name,
                c.name AS category_name,
                t.name AS file_type_name,
                t.code AS file_type_code,
                t.is_work_related AS is_work_related,
                s.name AS status_name,
                s.code AS status_code,
                s.color AS status_color,

                -- Costing Fields from the related table
                fc.budget_head_no,
                fc.proposed_estimated_cost,
                fc.contractor_premium,
                fc.sanctioned_amount,
                fc.revised_estimate_amount,

                CASE 
                    WHEN f.assigned_to IS NULL THEN 'Unassigned'
                    WHEN assigned_user.name IS NOT NULL AND assigned_efiling.designation IS NOT NULL AND assigned_efiling.designation != ''
                    THEN assigned_user.name || ' (' || assigned_efiling.designation || ')'
                    WHEN assigned_user.name IS NOT NULL THEN assigned_user.name
                    WHEN assigned_efiling.designation IS NOT NULL THEN assigned_efiling.designation
                    ELSE 'Unassigned'
                END AS assigned_to_name,
                ar.name AS current_stage_name,
                ar.code AS current_stage_code,
                ar.name AS current_stage,
                COALESCE(creator_users.name, 'Unknown') AS creator_user_name,
                creator_users.name AS created_by_name,
                creator_efiling.designation AS created_by_designation,
                CASE 
                    WHEN creator_efiling.designation IS NOT NULL AND creator_efiling.designation != '' 
                    THEN creator_users.name || ' (' || creator_efiling.designation || ')'
                    ELSE creator_users.name
                END AS created_by_name_with_designation,
                COALESCE(
                    (
                        SELECT json_agg(
                            json_build_object(
                                'id', ewr.id,
                                'work_request_id', ewr.work_request_id,
                                'seq_order', ewr.seq_order,
                                'created_at', ewr.created_at
                            ) ORDER BY ewr.seq_order ASC, ewr.id ASC
                        )
                        FROM public.efiling_file_work_requests ewr
                        WHERE ewr.file_id = f.id
                    ),
                    '[]'::json
                ) AS work_requests,
                COALESCE(
                    (
                        SELECT json_agg(ewr.work_request_id ORDER BY ewr.seq_order ASC, ewr.id ASC)
                        FROM public.efiling_file_work_requests ewr
                        WHERE ewr.file_id = f.id
                    ),
                    '[]'::json
                ) AS work_request_ids,
                CASE 
                    WHEN EXISTS (SELECT 1 FROM public.efiling_file_work_requests ewr WHERE ewr.file_id = f.id) THEN 'Yes'
                    ELSE 'No'
                END AS has_video_request,
                ${hasSlaDeadline ? `f.sla_deadline,` : `NULL as sla_deadline,`}
                ${hasSlaPaused ? `f.sla_paused,` : `false as sla_paused,`}
                ${hasSlaAccumulatedHours ? `f.sla_accumulated_hours,` : `0 as sla_accumulated_hours,`}
                ${hasSlaPauseCount ? `f.sla_pause_count,` : `0 as sla_pause_count,`}
                CASE 
                    WHEN ${hasSlaPaused ? 'f.sla_paused' : 'false'} THEN 'PAUSED'
                    WHEN ${hasSlaDeadline ? 'f.sla_deadline' : 'NULL'} IS NOT NULL AND ${hasSlaDeadline ? 'f.sla_deadline' : 'NULL'} < NOW() THEN 'BREACHED'
                    WHEN ${hasSlaDeadline ? 'f.sla_deadline' : 'NULL'} IS NOT NULL THEN 'ACTIVE'
                    ELSE 'PENDING'
                END AS sla_status,
                CASE
                    WHEN ${hasSlaPaused ? 'f.sla_paused' : 'false'} THEN NULL
                    WHEN ${hasSlaDeadline ? 'f.sla_deadline' : 'NULL'} IS NOT NULL THEN 
                        ROUND(EXTRACT(EPOCH FROM (${hasSlaDeadline ? 'f.sla_deadline' : 'NULL'} - NOW()))/3600.0, 2)
                    ELSE NULL
                END AS hours_remaining
            FROM efiling_files f
            LEFT JOIN efiling_files_costing fc ON f.id = fc.file_id
            LEFT JOIN efiling_departments d ON f.department_id = d.id
            LEFT JOIN efiling_file_categories c ON f.category_id = c.id
            LEFT JOIN efiling_file_types t ON f.file_type_id = t.id
            LEFT JOIN efiling_file_status s ON f.status_id = s.id
            LEFT JOIN efiling_users assigned_efiling ON f.assigned_to = assigned_efiling.id
            LEFT JOIN users assigned_user ON assigned_efiling.user_id = assigned_user.id
            LEFT JOIN efiling_roles ar ON assigned_efiling.efiling_role_id = ar.id
            LEFT JOIN efiling_users creator_efiling ON f.created_by = creator_efiling.id
            LEFT JOIN users creator_users ON creator_efiling.user_id = creator_users.id
            WHERE f.id = $1
        `, [id]);


        // Add before return NextResponse.json(...)
        // console.log("--- DEBUG CREATOR QUERY RESULT ---");
        // console.log("Sample Raw File Record:", {
        //     file_id: result.rows[0]?.id,
        //     created_by_raw: result.rows[0]?.created_by,
        //     creator_user_name: result.rows[0]?.creator_user_name,
        //     created_by_name: result.rows[0]?.created_by_name,
        //     created_by_name_with_designation: result.rows[0]?.created_by_name_with_designation
        // });
        if (result.rows.length === 0) {
            return NextResponse.json({ error: 'File not found' }, { status: 404 });
        }

        return NextResponse.json(result.rows[0]);

    } catch (error) {
        console.error('Error fetching file:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    } finally {
        if (client) {
            await client.release();
        }
    }
}

export async function PUT(request, { params }) {
    let client;
    try {
        // SECURITY: Require authentication
        const authResult = await requireAuth(request);
        if (authResult instanceof NextResponse) {
            return authResult;
        }
        const { user: sessionUser } = authResult;

        const { id } = await params;
        const body = await request.json();
        
        client = await connectToDatabase();
        
        // Fetch existing file alongside creator's role code
        const existingFile = await client.query(`
            SELECT f.*, r.code AS creator_role_code
            FROM efiling_files f
            LEFT JOIN efiling_users u ON f.created_by = u.id
            LEFT JOIN efiling_roles r ON u.efiling_role_id = r.id
            WHERE f.id = $1
        `, [id]);
        
        if (existingFile.rows.length === 0) {
            return NextResponse.json({ error: 'File not found' }, { status: 404 });
        }

        const existingRecord = existingFile.rows[0];

        // SECURITY: IDOR Fix - Check file access
        const fileId = parseInt(id, 10);
        const userId = parseInt(sessionUser.id, 10);
        const isAdmin = [1, 2].includes(parseInt(sessionUser.role, 10));
        
        const hasAccess = await checkFileAccess(client, fileId, userId, isAdmin);
        if (!hasAccess) {
            return NextResponse.json(
                { error: 'Forbidden - You do not have access to modify this file' },
                { status: 403 }
            );
        }

        // --- CAN_CREATE_ROLES VALIDATION FOR CREATOR ROLE ---
        if (body.file_type_id !== undefined && body.file_type_id !== null) {
            const targetFileTypeId = parseInt(body.file_type_id, 10);
            
            const ftCheck = await client.query(
                'SELECT name, category_id, can_create_roles FROM efiling_file_types WHERE id = $1',
                [targetFileTypeId]
            );

            if (ftCheck.rows.length > 0) {
                const { name: fileTypeName, category_id: targetCatId, can_create_roles } = ftCheck.rows[0];
                
                // 1. Verify file_type belongs to category if category is being updated/passed
                const activeCatId = body.category_id !== undefined 
                    ? parseInt(body.category_id, 10) 
                    : parseInt(existingRecord.category_id, 10);

                if (targetCatId && activeCatId && parseInt(targetCatId, 10) !== activeCatId) {
                    return NextResponse.json({ 
                        error: `Selected file type "${fileTypeName}" does not belong to the selected category.` 
                    }, { status: 400 });
                }

                // 2. Validate creator's role against can_create_roles
                if (can_create_roles) {
                    let allowedRoles = [];
                    if (Array.isArray(can_create_roles)) {
                        allowedRoles = can_create_roles;
                    } else if (typeof can_create_roles === 'string') {
                        try {
                            allowedRoles = JSON.parse(can_create_roles);
                        } catch (e) {
                            allowedRoles = can_create_roles.split(',').map(r => r.trim());
                        }
                    }

                    const creatorRole = existingRecord.creator_role_code;

                    if (creatorRole && allowedRoles.length > 0 && !allowedRoles.includes(creatorRole)) {
                        return NextResponse.json({ 
                            error: `This file type (${fileTypeName}) cannot be assigned because the creator's role (${creatorRole}) is not permitted to create it.` 
                        }, { status: 400 });
                    }
                }
            }
        }

        await client.query('BEGIN');

        // Dynamic Update for efiling_files
        const updateFields = [];
        const updateValues = [];
        let paramCount = 1;
        
        if (body.subject !== undefined) {
            updateFields.push(`subject = $${paramCount++}`);
            updateValues.push(body.subject);
        }
        
        if (body.category_id !== undefined) {
            updateFields.push(`category_id = $${paramCount++}`);
            updateValues.push(body.category_id);
        }

        if (body.file_type_id !== undefined) {
            updateFields.push(`file_type_id = $${paramCount++}`);
            updateValues.push(body.file_type_id);
        }
        
        if (body.department_id !== undefined) {
            updateFields.push(`department_id = $${paramCount++}`);
            updateValues.push(body.department_id);
        }
        
        if (body.status_id !== undefined) {
            updateFields.push(`status_id = $${paramCount++}`);
            updateValues.push(body.status_id);
        } 
        
        if (body.priority !== undefined) {
            updateFields.push(`priority = $${paramCount++}`);
            updateValues.push(body.priority);
        }
        
        if (body.confidentiality_level !== undefined) {
            updateFields.push(`confidentiality_level = $${paramCount++}`);
            updateValues.push(body.confidentiality_level);
        }
        
        if (body.assigned_to !== undefined) {
            updateFields.push(`assigned_to = $${paramCount++}`);
            updateValues.push(body.assigned_to);
        }
        
        if (body.remarks !== undefined) {
            updateFields.push(`remarks = $${paramCount++}`);
            updateValues.push(body.remarks);
        }
        
       
        
        let mainFileResult;
        if (updateFields.length > 0) {
            const query = `
                UPDATE efiling_files 
                SET ${updateFields.join(', ')}, updated_at = CURRENT_TIMESTAMP
                WHERE id = $${paramCount}
                RETURNING *
            `;
            const finalValues = [...updateValues, id];
            mainFileResult = await client.query(query, finalValues);
        }
        
        // Dynamic Update for efiling_files_costing
        const costFields = [];
        const costValues = [];
        let costParamCount = 1;

        if (body.budget_head_no !== undefined) {
            costFields.push(`budget_head_no = $${costParamCount++}`);
            costValues.push(body.budget_head_no);
        }
        if (body.proposed_estimated_cost !== undefined) {
            costFields.push(`proposed_estimated_cost = $${costParamCount++}`);
            costValues.push(body.proposed_estimated_cost);
        }
        if (body.contractor_premium !== undefined) {
            costFields.push(`contractor_premium = $${costParamCount++}`);
            costValues.push(body.contractor_premium);
        }
        if (body.sanctioned_amount !== undefined) {
            costFields.push(`sanctioned_amount = $${costParamCount++}`);
            costValues.push(body.sanctioned_amount);
        }
        if (body.revised_estimate_amount !== undefined) {
            costFields.push(`revised_estimate_amount = $${costParamCount++}`);
            costValues.push(body.revised_estimate_amount);
        }

        if (costFields.length > 0) {
            await client.query(`
                INSERT INTO efiling_files_costing (file_id, budget_head_no, proposed_estimated_cost, contractor_premium, sanctioned_amount, revised_estimate_amount)
                VALUES ($${costParamCount}, $1, $2, $3, $4, $5)
                ON CONFLICT (file_id) DO UPDATE 
                SET ${costFields.map((f, i) => `${f.split('=')[0].trim()} = EXCLUDED.${f.split('=')[0].trim()}`).join(', ')}
            `, [...costValues, id]);
        }

        if (body.append_work_request_id !== undefined && body.append_work_request_id !== null) {
            const newReqId = parseInt(body.append_work_request_id, 10);
            if (!Number.isInteger(newReqId) || newReqId <= 0) {
                await client.query('ROLLBACK');
                return NextResponse.json({ error: 'Invalid work request ID' }, { status: 400 });
            }

            // Verify work request exists
            const wrCheck = await client.query('SELECT id FROM public.work_requests WHERE id = $1', [newReqId]);
            if (wrCheck.rows.length === 0) {
                await client.query('ROLLBACK');
                return NextResponse.json({ error: `Work request #${newReqId} does not exist` }, { status: 400 });
            }

            // Reject duplicate on same file
            const dupCheck = await client.query(
                'SELECT 1 FROM public.efiling_file_work_requests WHERE file_id = $1 AND work_request_id = $2',
                [fileId, newReqId]
            );
            if (dupCheck.rows.length > 0) {
                await client.query('ROLLBACK');
                return NextResponse.json({ error: `Work request #${newReqId} is already linked to this file` }, { status: 400 });
            }

            // Resolve current efiling_users.id for added_by
            const efUserRes = await client.query(
                'SELECT id FROM public.efiling_users WHERE user_id = $1 AND is_active = true',
                [userId]
            );
            const addedBy = efUserRes.rows[0]?.id || null;

            // Auto-compute next seq_order
            await client.query(`
                INSERT INTO public.efiling_file_work_requests (file_id, work_request_id, seq_order, added_by)
                SELECT $1, $2, COALESCE(MAX(seq_order), 0) + 1, $3
                FROM public.efiling_file_work_requests
                WHERE file_id = $1
            `, [fileId, newReqId, addedBy]);
        }


        if (body.replace_work_requests !== undefined) {
            if (!isAdmin) {
                await client.query('ROLLBACK');
                return NextResponse.json(
                    { error: 'Forbidden - Only admins can edit existing video archiving request IDs' },
                    { status: 403 }
                );
            }

            if (!Array.isArray(body.replace_work_requests)) {
                await client.query('ROLLBACK');
                return NextResponse.json(
                    { error: 'replace_work_requests must be an array' },
                    { status: 400 }
                );
            }

            const existingRowsRes = await client.query(
                `SELECT id, work_request_id, seq_order
                 FROM public.efiling_file_work_requests
                 WHERE file_id = $1
                 ORDER BY seq_order ASC, id ASC`,
                [fileId]
            );
            const existingRows = existingRowsRes.rows;
            const existingById = new Map(existingRows.map((r) => [Number(r.id), r]));

            const normalizedIds = [];
            const updatesToApply = [];

            for (let i = 0; i < body.replace_work_requests.length; i++) {
                const item = body.replace_work_requests[i] || {};
                const rowId = item.id !== undefined && item.id !== null ? Number(item.id) : null;
                const targetRow = rowId ? existingById.get(rowId) : existingRows[i];

                if (!targetRow) {
                    await client.query('ROLLBACK');
                    return NextResponse.json(
                        { error: `Invalid junction row reference at index ${i}` },
                        { status: 400 }
                    );
                }

                const rawWrId = item.work_request_id;
                if (rawWrId === null || rawWrId === undefined || rawWrId === '' || rawWrId === 'none') {
                    updatesToApply.push({ id: targetRow.id, work_request_id: null });
                    continue;
                }

                const parsedWrId = parseInt(rawWrId, 10);
                if (!Number.isInteger(parsedWrId) || parsedWrId <= 0) {
                    await client.query('ROLLBACK');
                    return NextResponse.json(
                        { error: `Invalid work request ID: ${rawWrId}` },
                        { status: 400 }
                    );
                }

                const wrCheck = await client.query(
                    'SELECT id FROM public.work_requests WHERE id = $1',
                    [parsedWrId]
                );
                if (wrCheck.rows.length === 0) {
                    await client.query('ROLLBACK');
                    return NextResponse.json(
                        { error: `Work request #${parsedWrId} does not exist` },
                        { status: 400 }
                    );
                }

                if (normalizedIds.includes(parsedWrId)) {
                    await client.query('ROLLBACK');
                    return NextResponse.json(
                        { error: `Duplicate work request #${parsedWrId} is not allowed on the same file` },
                        { status: 400 }
                    );
                }

                normalizedIds.push(parsedWrId);
                updatesToApply.push({ id: targetRow.id, work_request_id: parsedWrId });
            }

            for (const upd of updatesToApply) {
                if (upd.work_request_id === null) {
                    await client.query(
                        'DELETE FROM public.efiling_file_work_requests WHERE id = $1 AND file_id = $2',
                        [upd.id, fileId]
                    );
                } else {
                    await client.query(
                        `UPDATE public.efiling_file_work_requests
                         SET work_request_id = $1
                         WHERE id = $2 AND file_id = $3`,
                        [upd.work_request_id, upd.id, fileId]
                    );
                }
            }
        }


        await client.query('COMMIT');
        
        const updatedRes = await client.query(`
            SELECT 
                f.*,
                d.name AS department_name,
                c.name AS category_name,
                t.name AS file_type_name,
                t.code AS file_type_code,
                t.is_work_related AS is_work_related,
                s.name AS status_name,
                s.code AS status_code,
                s.color AS status_color,
                fc.budget_head_no,
                fc.proposed_estimated_cost,
                fc.contractor_premium,
                fc.sanctioned_amount,
                fc.revised_estimate_amount,
                COALESCE(
                    (
                        SELECT json_agg(
                            json_build_object(
                                'id', ewr.id,
                                'work_request_id', ewr.work_request_id,
                                'seq_order', ewr.seq_order,
                                'created_at', ewr.created_at
                            ) ORDER BY ewr.seq_order ASC, ewr.id ASC
                        )
                        FROM public.efiling_file_work_requests ewr
                        WHERE ewr.file_id = f.id
                    ),
                    '[]'::json
                ) AS work_requests,
                COALESCE(
                    (
                        SELECT json_agg(ewr.work_request_id ORDER BY ewr.seq_order ASC, ewr.id ASC)
                        FROM public.efiling_file_work_requests ewr
                        WHERE ewr.file_id = f.id
                    ),
                    '[]'::json
                ) AS work_request_ids,
                CASE 
                    WHEN EXISTS (SELECT 1 FROM public.efiling_file_work_requests ewr WHERE ewr.file_id = f.id) THEN 'Yes'
                    ELSE 'No'
                END AS has_video_request
            FROM efiling_files f
            LEFT JOIN efiling_files_costing fc ON f.id = fc.file_id
            LEFT JOIN efiling_departments d ON f.department_id = d.id
            LEFT JOIN efiling_file_categories c ON f.category_id = c.id
            LEFT JOIN efiling_file_types t ON f.file_type_id = t.id
            LEFT JOIN efiling_file_status s ON f.status_id = s.id
            WHERE f.id = $1
        `, [fileId]);

        return NextResponse.json(updatedRes.rows[0] || mainFileResult?.rows[0] || { success: true });


    } catch (error) {
        if (client) await client.query('ROLLBACK');
        console.error('Database error:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    } finally {
        if (client) await client.release();
    }
}

export async function DELETE(request, { params }) {
    let client;
    try {
        // SECURITY: Require admin authentication
        const authResult = await requireAuth(request);
        if (authResult instanceof NextResponse) {
            return authResult;
        }
        const { user: sessionUser } = authResult;

        const { id } = await params;

        // SECURITY: IDOR Fix - Admin-only delete
        const isAdmin = [1, 2].includes(parseInt(sessionUser.role));
        if (!isAdmin) {
            return NextResponse.json({ error: 'Forbidden - Admin access required' }, { status: 403 });
        }

        client = await connectToDatabase();

        // Check if file exists
        const existingFile = await client.query(
            'SELECT id, file_number FROM efiling_files WHERE id = $1',
            [id]
        );
        if (existingFile.rows.length === 0) {
            return NextResponse.json({ error: 'File not found' }, { status: 404 });
        }

        await client.query('BEGIN');

        // Clean up non-cascading dependencies first (some FKs lack ON DELETE CASCADE)
        await client.query('DELETE FROM efiling_document_comments WHERE file_id = $1', [id]);
        await client.query('DELETE FROM efiling_user_actions WHERE file_id::text = $1::text', [String(id)]);
        await client.query('DELETE FROM efiling_file_attachments WHERE file_id = $1', [String(id)]);

        // Proactively clear related records even if cascades exist (idempotent)
        await client.query('DELETE FROM efiling_documents WHERE file_id = $1', [id]);
        await client.query('DELETE FROM efiling_document_pages WHERE file_id = $1', [id]);
        await client.query('DELETE FROM efiling_document_signatures WHERE file_id = $1', [id]);
        await client.query('DELETE FROM efiling_file_movements WHERE file_id = $1', [id]);
        await client.query('DELETE FROM efiling_notifications WHERE file_id = $1', [id]);
        await client.query('DELETE FROM efiling_signatures WHERE file_id = $1', [id]);

        // Finally delete the file
        await client.query('DELETE FROM efiling_files WHERE id = $1', [id]);

        await client.query('COMMIT');

        return NextResponse.json({ success: true, message: 'File and related data deleted successfully' });
    } catch (error) {
        console.error('Database error:', error);
        if (client) {
            try { await client.query('ROLLBACK'); } catch {}
        }
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    } finally {
        if (client) {
            await client.release();
        }
    }
} 