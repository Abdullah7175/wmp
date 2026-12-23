import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { connectToDatabase } from '@/lib/db';
import { eFileActionLogger, EFILING_ACTION_TYPES, EFILING_ENTITY_TYPES } from '@/lib/efilingActionLogger';
import { auth } from '@/auth';
import { getFiscalYear } from '@/lib/utils'; 

export const dynamic = 'force-dynamic';

export async function GET(request) {
    // SECURITY: Require authentication
    const session = await auth();
    if (!session?.user) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    
    // Helper function to parse and validate integer parameters
    const parseIntegerParam = (value, paramName) => {
        if (!value || value === 'undefined' || value === 'null' || value.trim() === '') {
            return null;
        }
        const parsed = parseInt(value, 10);
        if (isNaN(parsed) || parsed <= 0) {
            console.warn(`Invalid ${paramName} parameter: ${value}`);
            return null;
        }
        return parsed;
    };
    
    const department_id = parseIntegerParam(searchParams.get('department_id'), 'department_id');
    const status_id = parseIntegerParam(searchParams.get('status_id'), 'status_id');
    const created_by = parseIntegerParam(searchParams.get('created_by'), 'created_by');
    const assigned_to = parseIntegerParam(searchParams.get('assigned_to'), 'assigned_to');
    const cc_to = parseIntegerParam(searchParams.get('cc_to'), 'cc_to');
    const work_request_id = parseIntegerParam(searchParams.get('work_request_id'), 'work_request_id');
    const priority = searchParams.get('priority'); // String, not integer
    
    // New filter parameters
    const file_id = parseIntegerParam(searchParams.get('file_id'), 'file_id');
    const district_id = parseIntegerParam(searchParams.get('district_id'), 'district_id');
    const town_id = parseIntegerParam(searchParams.get('town_id'), 'town_id');
    const division_id = parseIntegerParam(searchParams.get('division_id'), 'division_id');
    const zone_id = parseIntegerParam(searchParams.get('zone_id'), 'zone_id');
    const category_id = parseIntegerParam(searchParams.get('category_id'), 'category_id');
    const file_type_id = parseIntegerParam(searchParams.get('file_type_id'), 'file_type_id');
    const subject_search = searchParams.get('subject_search'); // Text search
    const file_number_search = searchParams.get('file_number_search'); // Text search
    const date_from = searchParams.get('date_from'); // Date string
    const date_to = searchParams.get('date_to'); // Date string
    
   
    
    // Add authentication check for general access
    try {
        // Log request details for debugging
        const cookieHeader = request.headers.get('cookie');
        const cookieStore = await cookies();
        const sessionCookie = cookieStore.get('next-auth.session-token') ||
            cookieStore.get('__Secure-next-auth.session-token') ||
            cookieStore.get('authjs.session-token') ||
            cookieStore.get('__Secure-authjs.session-token');
        
        const session = await auth();
        
        // Better error logging
        if (!session) {
            console.error('Files route - No session found. Cookies:', cookieHeader ? 'Present' : 'Missing', 'Session cookie:', sessionCookie ? 'Present' : 'Missing');
            return NextResponse.json({ error: 'Unauthorized - No session' }, { status: 401 });
        }
        
        if (!session.user) {
            console.error('Files route - No user in session:', JSON.stringify(session, null, 2));
            return NextResponse.json({ error: 'Unauthorized - No user in session' }, { status: 401 });
        }
        
        if (!session.user.id) {
            console.error('Files route - No user ID in session:', JSON.stringify(session.user, null, 2));
            return NextResponse.json({ error: 'Unauthorized - No user ID' }, { status: 401 });
        }
        
        // Allow access for admin/manager roles (1,2) or efiling users
        if (![1,2].includes(parseInt(session.user.role))) {
            // Check if this is an efiling user
            const client = await connectToDatabase();
            try {
                const efilingUserCheck = await client.query(
                    'SELECT id FROM efiling_users WHERE user_id = $1 AND is_active = true', 
                    [session.user.id]
                );
                if (efilingUserCheck.rows.length === 0) {
                    await client.release();
                    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
                }
                await client.release();
            } catch (dbError) {
                console.error('Database error checking efiling user:', dbError);
                return NextResponse.json({ error: 'Database error' }, { status: 500 });
            }
        }

    } catch (authError) {
        console.error('Authentication error:', authError);
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    
    const client = await connectToDatabase();
    
    try {
        // Ensure CC table exists before filtering by CC visibility
        await client.query(`
            CREATE TABLE IF NOT EXISTS public.efiling_file_cc (
                id serial4 NOT NULL,
                file_id int4 NOT NULL,
                cc_user_id int4 NOT NULL,
                marked_by int4 NOT NULL,
                remarks text NULL,
                created_at timestamp DEFAULT CURRENT_TIMESTAMP NULL,
                CONSTRAINT efiling_file_cc_pkey PRIMARY KEY (id)
            )
        `);

        // Check if the efiling_files table exists
        try {
            const tableCheck = await client.query(`
                SELECT EXISTS (
                    SELECT FROM information_schema.tables 
                    WHERE table_schema = 'public' 
                    AND table_name = 'efiling_files'
                );
            `);
            
            if (!tableCheck.rows[0].exists) {
                return NextResponse.json({ error: 'efiling_files table does not exist' }, { status: 500 });
            }
        } catch (tableError) {
            console.error('Error checking table existence:', tableError);
            return NextResponse.json({ error: 'Database schema error' }, { status: 500 });
        }
        
        if (id) {
            try {
                // First, let's try a simple query to see if the file exists
                const simpleQuery = 'SELECT * FROM efiling_files WHERE id = $1';
                console.log('Fetching file with ID:', id);
                const simpleResult = await client.query(simpleQuery, [id]);
                console.log('Simple file query result:', simpleResult.rows.length, 'rows found');
                
                if (simpleResult.rows.length === 0) {
                    return NextResponse.json({ error: 'File not found' }, { status: 404 });
                }

                // Access control: only creator or current assignee may view
                try {
                    const session = await auth();
                    if (!session?.user?.id) {
                        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
                    }
                    // Admin/Manager bypasses ACL for single file fetch
                    if (![1,2].includes(parseInt(session.user.role))) {
                        const userId = session.user.id;
                        const efUserRes = await client.query('SELECT id FROM efiling_users WHERE user_id = $1 AND is_active = true', [userId]);
                        const efUserId = efUserRes.rows[0]?.id;
                        if (!efUserId) {
                            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
                        }
                        const aclRes = await client.query(`
                            SELECT 1
                            FROM efiling_files f
                            WHERE f.id = $1 AND (
                                f.created_by = $2
                                OR f.assigned_to = $2
                                OR EXISTS (
                                    SELECT 1 FROM efiling_file_cc cc
                                    WHERE cc.file_id = f.id AND cc.cc_user_id = $2
                                )
                            )
                        `, [id, efUserId]);
                        if (aclRes.rows.length === 0) {
                            return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
                        }
                    }
                } catch (aclErr) {
                    console.error('ACL check error:', aclErr);
                    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
                }
                
                // Now let's try the full query with JOINs
                const fullQuery = `
                    SELECT f.*, 
                           c.name AS category_name,
                           d.name AS department_name,
                           s.name AS status_name,
                           s.code AS status_code,
                           s.color AS status_color,
                           cost.budget_head_no,
                           cost.proposed_estimated_cost,
                           cost.contractor_premium,
                           cost.sanctioned_amount,
                           cost.revised_estimate_amount,

                           COALESCE(ab.designation, 'Unassigned') AS assigned_to_name,
                           COALESCE(fc.proposed_estimated_cost, 0) AS costing,
                           fc.budget_head_no as budget_head,

                           cr_users.name AS created_by_name,
                           cr_users.name AS creator_user_name
                    FROM efiling_files f
                    LEFT JOIN efiling_file_categories c ON f.category_id = c.id
                    LEFT JOIN efiling_departments d ON f.department_id = d.id
                    LEFT JOIN efiling_file_status s ON f.status_id = s.id
                    LEFT JOIN efiling_users ab ON f.assigned_to = ab.id
                    LEFT JOIN efiling_users cr ON f.created_by = cr.id
                    LEFT JOIN users cr_users ON cr.user_id = cr_users.id
                    LEFT JOIN efiling_files_costing cost ON f.id = cost.file_id
                    WHERE f.id = $1
                `;
                
                const fullResult = await client.query(fullQuery, [id]);
                console.log('Full file query result:', fullResult.rows.length, 'rows found');
                
                return NextResponse.json(fullResult.rows[0]);
            } catch (error) {
                console.error('Error fetching single file:', error);
                const { handleDatabaseError } = await import('@/lib/errorHandler');
                const dbError = handleDatabaseError(error, 'fetch file');
                return NextResponse.json(
                    { error: dbError.error },
                    { status: dbError.status }
                );
            }
        } else {
            // We'll compute total with filters later; also compute overall for logs
            // Check if optional tables and columns exist
            let hasDocumentSignaturesTable = false;
            let hasFileTypesTable = false;
            let hasSlaDeadline = false;
            let hasSlaPaused = false;
            let hasSlaAccumulatedHours = false;
            let hasSlaPauseCount = false;
            try {
                const [signaturesCheck, fileTypesCheck, slaDeadlineCheck, slaPausedCheck, slaAccumulatedHoursCheck, slaPauseCountCheck] = await Promise.all([
                    client.query(`
                        SELECT EXISTS (
                            SELECT FROM information_schema.tables 
                            WHERE table_schema = 'public' 
                            AND table_name = 'efiling_document_signatures'
                        );
                    `),
                    client.query(`
                        SELECT EXISTS (
                            SELECT FROM information_schema.tables 
                            WHERE table_schema = 'public' 
                            AND table_name = 'efiling_file_types'
                        );
                    `),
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
                hasDocumentSignaturesTable = signaturesCheck.rows[0]?.exists || false;
                hasFileTypesTable = fileTypesCheck.rows[0]?.exists || false;
                hasSlaDeadline = slaDeadlineCheck.rows[0]?.exists || false;
                hasSlaPaused = slaPausedCheck.rows[0]?.exists || false;
                hasSlaAccumulatedHours = slaAccumulatedHoursCheck.rows[0]?.exists || false;
                hasSlaPauseCount = slaPauseCountCheck.rows[0]?.exists || false;
            } catch (checkError) {
                console.warn('Could not check for optional tables/columns:', checkError.message);
            }
            
            let query = `
                SELECT DISTINCT ON (f.id)
                       f.id,
                       f.file_number,
                       f.subject,
                       f.category_id,
                       f.department_id,
                       f.status_id,
                       f.priority,
                       f.confidentiality_level,
                        COALESCE(
                            (
                                SELECT json_agg(ewr.work_request_id ORDER BY ewr.seq_order ASC, ewr.id ASC)
                                FROM public.efiling_file_work_requests ewr
                                WHERE ewr.file_id = f.id
                            ),
                            '[]'::json
                        ) AS work_request_ids,
                       f.created_by,
                       f.assigned_to,
                       f.created_at,
                       f.updated_at,
                       f.closed_at,
                       f.remarks,
                       f.file_type_id,
                       f.sla_breached,
                       f.page_count,
                       f.district_id,
                       f.town_id,
                       f.division_id,
                       f.workflow_state_id,
                       f.sla_paused_at,
                       f.tso_recommendation_comment,
                       f.tso_recommendation_timestamp,
                       f.tso_flag,
                       c.name as category_name,
                       d.name as department_name,
                       s.name as status_name, s.code as status_code, s.color as status_color,
                       COALESCE(ab.designation, 'Unassigned') as assigned_to_name,
                       COALESCE(fc.proposed_estimated_cost, 0) AS costing,
                       fc.budget_head_no as budget_head,
                       r.name as assigned_to_role_name,
                       cr_users.name as creator_user_name,
                       curr_users.name as current_assignee_user_name,
                       ${hasDocumentSignaturesTable ? `ls.last_signed_by_name,
                       ls.last_signed_at,` : `NULL as last_signed_by_name,
                       NULL as last_signed_at,`}
                       ${hasSlaDeadline ? `f.sla_deadline,
                       (f.sla_deadline IS NOT NULL AND f.sla_deadline < NOW()) as is_sla_breached,
                       ROUND(EXTRACT(EPOCH FROM (f.sla_deadline - NOW()))/60.0) as minutes_remaining,` : `NULL as sla_deadline,
                       false as is_sla_breached,
                       NULL as minutes_remaining,`}
                       ${hasSlaPaused ? `f.sla_paused,` : `false as sla_paused,`}
                       ${hasSlaAccumulatedHours ? `f.sla_accumulated_hours,` : `0 as sla_accumulated_hours,`}
                       ${hasSlaPauseCount ? `f.sla_pause_count,` : `0 as sla_pause_count,`}
                       ${hasFileTypesTable ? `ft.name as file_type_name,
                       ft.code as file_type_code,` : `NULL as file_type_name,
                       NULL as file_type_code,`}
                       r.name as current_stage_name,
                       r.code as current_stage_code,
                       r.name as current_stage
                FROM efiling_files f
                LEFT JOIN efiling_file_categories c ON f.category_id = c.id
                LEFT JOIN efiling_departments d ON f.department_id = d.id
                LEFT JOIN efiling_file_status s ON f.status_id = s.id
                LEFT JOIN efiling_files_costing fc ON f.id = fc.file_id
                ${hasFileTypesTable ? `LEFT JOIN efiling_file_types ft ON f.file_type_id = ft.id` : ''}
                LEFT JOIN efiling_users ab ON f.assigned_to = ab.id
                LEFT JOIN efiling_roles r ON ab.efiling_role_id = r.id
                LEFT JOIN efiling_users cr ON f.created_by = cr.id
                LEFT JOIN users cr_users ON cr.user_id = cr_users.id
                LEFT JOIN efiling_users curr ON curr.id = f.assigned_to
                LEFT JOIN users curr_users ON curr.user_id = curr_users.id
                ${hasDocumentSignaturesTable ? `LEFT JOIN LATERAL (
                    SELECT user_name as last_signed_by_name, "timestamp" as last_signed_at
                    FROM efiling_document_signatures
                    WHERE file_id = f.id
                    ORDER BY "timestamp" DESC
                    LIMIT 1
                ) ls ON true` : ''}
            `;
            const params = [];
            const conditions = [];
            let paramIndex = 1;
            
            if (department_id) {
                conditions.push(`f.department_id = $${paramIndex}`);
                params.push(department_id);
                paramIndex++;
            }
            
            if (status_id) {
                conditions.push(`f.status_id = $${paramIndex}`);
                params.push(status_id);
                paramIndex++;
            }
            
            if (created_by) {
                conditions.push(`f.created_by = $${paramIndex}`);
                params.push(created_by);
                paramIndex++;
            }
            
            if (assigned_to) {
                conditions.push(`f.assigned_to = $${paramIndex}`);
                params.push(assigned_to);
                paramIndex++;
            }

            if (cc_to) {
                // CC list: files carbon-copied to this user, excluding ones they own or are assigned
                conditions.push(`EXISTS (
                    SELECT 1 FROM efiling_file_cc cc
                    WHERE cc.file_id = f.id AND cc.cc_user_id = $${paramIndex}
                )`);
                params.push(cc_to);
                paramIndex++;
                conditions.push(`(f.assigned_to IS DISTINCT FROM $${paramIndex})`);
                params.push(cc_to);
                paramIndex++;
                conditions.push(`(f.created_by IS DISTINCT FROM $${paramIndex})`);
                params.push(cc_to);
                paramIndex++;
            }
            
            if (priority) {
                conditions.push(`f.priority = $${paramIndex}`);
                params.push(priority);
                paramIndex++;
            }
            
            // New filter conditions
            if (file_id) {
                conditions.push(`f.id = $${paramIndex}`);
                params.push(file_id);
                paramIndex++;
            }
            
            if (district_id) {
                conditions.push(`f.district_id = $${paramIndex}`);
                params.push(district_id);
                paramIndex++;
            }
            
            if (town_id) {
                conditions.push(`f.town_id = $${paramIndex}`);
                params.push(town_id);
                paramIndex++;
            }
            
            if (division_id) {
                conditions.push(`f.division_id = $${paramIndex}`);
                params.push(division_id);
                paramIndex++;
            }
            
            if (zone_id) {
                conditions.push(`f.zone_id = $${paramIndex}`);
                params.push(zone_id);
                paramIndex++;
            }
            
            if (category_id) {
                conditions.push(`f.category_id = $${paramIndex}`);
                params.push(category_id);
                paramIndex++;
            }
            
            if (file_type_id) {
                conditions.push(`f.file_type_id = $${paramIndex}`);
                params.push(file_type_id);
                paramIndex++;
            }
            
            if (subject_search) {
                conditions.push(`LOWER(f.subject) LIKE $${paramIndex}`);
                params.push(`%${subject_search.toLowerCase()}%`);
                paramIndex++;
            }
            
            if (file_number_search) {
                conditions.push(`LOWER(f.file_number) LIKE $${paramIndex}`);
                params.push(`%${file_number_search.toLowerCase()}%`);
                paramIndex++;
            }
            
            if (date_from) {
                conditions.push(`DATE(f.created_at) >= $${paramIndex}`);
                params.push(date_from);
                paramIndex++;
            }
            
            if (date_to) {
                conditions.push(`DATE(f.created_at) <= $${paramIndex}`);
                params.push(date_to);
                paramIndex++;
            }
            
            // Add user-based filtering for efiling users (only if no specific filters are applied)
            const session = await auth();
            if (
                session?.user?.id &&
                ![1,2].includes(parseInt(session.user.role)) &&
                !created_by &&
                !assigned_to &&
                !cc_to
            ) {
                // For efiling users, only show files they created, are assigned to, or are CC'd on
                const efilingUserRes = await client.query(
                    'SELECT id FROM efiling_users WHERE user_id = $1 AND is_active = true', 
                    [session.user.id]
                );
                if (efilingUserRes.rows.length > 0) {
                    const efilingUserId = efilingUserRes.rows[0].id;
                    conditions.push(`(
                        f.created_by = $${paramIndex}
                        OR f.assigned_to = $${paramIndex}
                        OR EXISTS (
                            SELECT 1 FROM efiling_file_cc cc
                            WHERE cc.file_id = f.id AND cc.cc_user_id = $${paramIndex}
                        )
                    )`);
                    params.push(efilingUserId);
                    paramIndex++;
                }
            }
            
            if (conditions.length > 0) {
                query += ` WHERE ${conditions.join(' AND ')}`;
            }

            // Build total count with same filters (without joins)
            let totalCountQuery = 'SELECT COUNT(*) as total FROM efiling_files f';
            if (conditions.length > 0) {
                totalCountQuery += ` WHERE ${conditions.join(' AND ')}`;
            }
            const totalCountRes = await client.query(totalCountQuery, params);
            const totalCount = parseInt(totalCountRes.rows[0]?.total || '0');

            query = `SELECT * FROM (${query} ORDER BY f.id) AS files_list
                     ORDER BY files_list.created_at DESC, files_list.id DESC`;

            // const listLimit = parseIntegerParam(searchParams.get('limit'), 'limit');
            // if (listLimit) {
            //     query += ` LIMIT $${paramIndex}`;
            //     params.push(Math.min(listLimit, 500));
            // }
            
            const result = await client.query(query, params);
            
            return NextResponse.json({
                success: true,
                files: result.rows,
                total: totalCount
            });
        }
    } catch (error) {
        const { handleDatabaseError } = await import('@/lib/errorHandler');
        const dbError = handleDatabaseError(error, 'fetch files');
        return NextResponse.json(
            { error: dbError.error },
            { status: dbError.status }
        );
    } finally {
        if (client) await client.release();
    }
}

export async function POST(request) {
    const client = await connectToDatabase();
    
    try {
        const body = await request.json();
        const { 
            subject, 
            category_id, 
            department_id, 
            work_request_id,
            assigned_to,
            remarks,
            file_type_id,
            budget_head_no,
            proposed_estimated_cost,
            contractor_premium,
            sanctioned_amount,
            revised_estimate_amount
        } = body;
        
        // Validate required fields
        if (!subject || !category_id || !department_id) {
            return NextResponse.json({ 
                error: 'Subject, category, and department are required' 
            }, { status: 400 });
        }
        
        // Get current user from session token
        const session = await auth();
        if (!session?.user?.id) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }
        const currentUserId = session.user.id;
        
        // Get user's efiling_users.id, department, and geography
        const userQuery = await client.query(`
            SELECT eu.id as efiling_user_id, eu.department_id, eu.efiling_role_id, 
                   eu.district_id, eu.town_id, eu.division_id,
                   d.name as department_name, d.department_type
            FROM efiling_users eu 
            JOIN users u ON eu.user_id = u.id 
            JOIN efiling_departments d ON eu.department_id = d.id
            WHERE u.id = $1 AND eu.is_active = true
        `, [currentUserId]);
        
        if (userQuery.rows.length === 0) {
            return NextResponse.json({ 
                error: 'User not found or not active in e-filing system' 
            }, { status: 403 });
        }
        
        const userData = userQuery.rows[0];
        const createdBy = userData.efiling_user_id;
        const userDept = userData.department_id;
        const userDistrictId = userData.district_id;
        const userTownId = userData.town_id;
        const userDivisionId = userData.division_id;
        const userDeptType = userData.department_type;
        
        // Resolve user's role code (for role-code-based checks)
        let userRoleCode = null;
        try {
            const roleRes = await client.query(
                'SELECT code FROM efiling_roles WHERE id = $1',
                [userData.efiling_role_id]
            );
            userRoleCode = roleRes.rows[0]?.code || null;
        } catch (e) {
            // ignore, will fail later if needed
        }
        
        // If a file_type_id is provided, fetch its metadata first to drive validation
        let fileTypeMeta = null;
        if (file_type_id) {
            const ftRes = await client.query(
                'SELECT id, code, can_create_roles, department_id as ft_department_id, category_id as ft_category_id, is_active FROM efiling_file_types WHERE id = $1',
                [file_type_id]
            );
            if (ftRes.rows.length === 0 || ftRes.rows[0].is_active === false) {
                return NextResponse.json({ error: 'Invalid or inactive file type' }, { status: 400 });
            }
            fileTypeMeta = ftRes.rows[0];
        }
        
        // Department ownership check: prefer the file type's department when provided
        const effectiveDeptId = parseInt(department_id) || userDept;
        // if (effectiveDeptId !== userDept) {
        //     return NextResponse.json({ 
        //         error: `You can only create files for your department. Required: ${effectiveDeptId}, Yours: ${userDept}` 
        //     }, { status: 403 });
        // }
        
        if (!createdBy) {
            return NextResponse.json({ 
                error: 'No active e-filing users found. Please create a user first.' 
            }, { status: 500 });
        }
        
        // If a file_type_id is provided, enforce creator permissions using role codes
        if (file_type_id && fileTypeMeta) {
            try {
                const canCreateRaw = fileTypeMeta.can_create_roles;
                let allowedList = [];
                if (Array.isArray(canCreateRaw)) {
                    allowedList = canCreateRaw;
                } else if (typeof canCreateRaw === 'string') {
                    const trimmed = canCreateRaw.trim();
                    if (trimmed.startsWith('[')) {
                        try { allowedList = JSON.parse(trimmed); } catch { allowedList = []; }
                    } else {
                        allowedList = trimmed.split(',').map(s => s.trim()).filter(Boolean);
                    }
                }
                const roleMatches = (roleCode, pattern) => {
                    if (!roleCode || !pattern) return false;
                    const rc = roleCode.toUpperCase();
                    const p = String(pattern).toUpperCase();
                    if (p.endsWith('*')) return rc.startsWith(p.slice(0, -1));
                    if (p.length <= 4) return rc.includes(p);
                    return rc === p;
                };
                const isAllowed = allowedList.some(p => roleMatches(userRoleCode, p));
                if (!isAllowed) {
                    return NextResponse.json({ 
                        error: `Your role (${userRoleCode || 'UNKNOWN'}) is not permitted to create this file type` 
                    }, { status: 403 });
                }
            } catch (permErr) {
                console.error('Error checking file type creator permissions:', permErr);
                return NextResponse.json({ error: 'Permission check failed' }, { status: 500 });
            }
        }
        
        // Generate file number (format: DEPT/FISCAL_YEAR/SEQUENTIAL, e.g., WB/2025-26/0001)
        const now = new Date();
        const fiscalYear = getFiscalYear(now);
        const deptToUse = effectiveDeptId || parseInt(department_id) || userDept;
        const deptQuery = await client.query(
            'SELECT code FROM efiling_departments WHERE id = $1',
            [deptToUse]
        );
        
        if (deptQuery.rows.length === 0) {
            return NextResponse.json({ error: 'Department not found' }, { status: 400 });
        }
        
        const deptCode = deptQuery.rows[0].code;
        
        // Calculate fiscal year start and end dates for SQL matching
        const currentYear = now.getFullYear();
        const currentMonth = now.getMonth() + 1; // 1-12
        let fiscalYearStart, fiscalYearEnd;
        
        if (currentMonth >= 7) {
            // July 1 - December 31: Fiscal year is current year to next year
            fiscalYearStart = new Date(currentYear, 6, 1); // July 1
            fiscalYearEnd = new Date(currentYear + 1, 5, 30, 23, 59, 59); // June 30 next year
        } else {
            // January 1 - June 30: Fiscal year is previous year to current year
            fiscalYearStart = new Date(currentYear - 1, 6, 1); // July 1 previous year
            fiscalYearEnd = new Date(currentYear, 5, 30, 23, 59, 59); // June 30 current year
        }
        
        // Get next sequence number for this department and fiscal year
        // Match files created within the fiscal year period AND with matching fiscal year pattern
        const seqQuery = await client.query(
            `SELECT COALESCE(MAX(CAST(SUBSTRING(file_number FROM '\\d{4}$') AS INTEGER)), 0) + 1 as next_seq 
             FROM efiling_files 
             WHERE department_id = $1 
             AND created_at >= $2
             AND created_at <= $3
             AND file_number LIKE $4`,
            [deptToUse, fiscalYearStart, fiscalYearEnd, `${deptCode}/${fiscalYear}/%`]
        );
        
        let sequence = seqQuery.rows[0].next_seq;
        let fileNumber = `${deptCode}/${fiscalYear}/${sequence.toString().padStart(4, '0')}`;
        
        // Double-check if file number exists and increment if needed
        let attempts = 0;
        while (attempts < 10) {
            const existsQuery = await client.query(
                'SELECT id FROM efiling_files WHERE file_number = $1',
                [fileNumber]
            );
            
            if (existsQuery.rows.length === 0) {
                break; // File number is unique
            }
            
            // File number exists, increment and try again
            sequence++;
            fileNumber = `${deptCode}/${fiscalYear}/${sequence.toString().padStart(4, '0')}`;
            attempts++;
        }
        
        if (attempts >= 10) {
            return NextResponse.json({ 
                error: 'Unable to generate unique file number after multiple attempts' 
            }, { status: 500 });
        }
        
        // Get default status (Draft)
        const statusQuery = await client.query(
            'SELECT id FROM efiling_file_status WHERE code = $1',
            ['DRAFT']
        );
        
        if (statusQuery.rows.length === 0) {
            return NextResponse.json({ error: 'Default status not found' }, { status: 500 });
        }
        
        const statusId = statusQuery.rows[0].id;
        console.log('Using status ID:', statusId, 'for DRAFT status');
        
        // Workflow templates deprecated - using geographic routing instead
        
        // Create file with geographic fields auto-populated from creator
        await client.query('BEGIN');

        try {
        const query = `
            INSERT INTO efiling_files (
                file_number, subject, category_id, department_id, status_id,
                priority, confidentiality_level,  created_by, assigned_to, remarks, 
                file_type_id, district_id, town_id, division_id
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
            RETURNING *
        `;
        
        const categoryToUse = fileTypeMeta?.ft_category_id ?? category_id;
        
        console.log('Inserting file with values:', {
            fileNumber, subject, category_id: categoryToUse, department_id: deptToUse, statusId,
            priority: 'high', confidentiality_level: 'normal', 
            created_by: createdBy, assigned_to: assigned_to || null, remarks, file_type_id
        });
        
        // Auto-populate geography based on:
        // 1. User's geographic assignments (personal location)
        // 2. Department locations from efiling_department_locations table (department location)
        // Priority: User's personal location > Department location
        
        let fileDistrictId = null;
        let fileTownId = null;
        let fileDivisionId = null;
        
        
        // First, use user's personal geographic assignments if available
        if (userDeptType === 'district') {
            fileDistrictId = userDistrictId;
            fileTownId = userTownId;
        }
        
        // Set division_id if user has a division assignment (for divisional roles)
        if (userDivisionId != null) {
            fileDivisionId = userDivisionId;
        }
        
        // If file geography is still incomplete, use department locations as fallback
        if (deptToUse && (!fileDivisionId || !fileTownId || !fileDistrictId)) {
            try {
                const deptLocRes = await client.query(
                    `SELECT division_id, district_id, town_id, zone_id
                     FROM efiling_department_locations 
                     WHERE department_id = $1 
                     ORDER BY 
                         CASE WHEN division_id IS NOT NULL THEN 1 ELSE 2 END,
                         CASE WHEN town_id IS NOT NULL THEN 1 ELSE 2 END,
                         CASE WHEN district_id IS NOT NULL THEN 1 ELSE 2 END
                     LIMIT 1`,
                    [deptToUse]
                );
                
                if (deptLocRes.rows.length > 0) {
                    const deptLoc = deptLocRes.rows[0];
                    // Use department location to populate missing file geography
                    // Priority: division > town > district
                    if (!fileDivisionId && deptLoc.division_id) {
                        fileDivisionId = deptLoc.division_id;
                    }
                    if (!fileTownId && deptLoc.town_id) {
                        fileTownId = deptLoc.town_id;
                    }
                    if (!fileDistrictId && deptLoc.district_id) {
                        fileDistrictId = deptLoc.district_id;
                    }
                }
            } catch (deptLocError) {
                console.warn('Could not fetch department locations for file geography:', deptLocError.message);
                // Continue without department location - file geography may remain null
            }
        }
        
        const result = await client.query(query, [
            fileNumber, subject, categoryToUse, deptToUse, statusId,
            'high', 'normal',  createdBy, assigned_to || null, remarks, 
            file_type_id || null, fileDistrictId, fileTownId, fileDivisionId
        ]);
        const newFileId = result.rows[0].id;
        // 2. Create the costing entry (Fields 1, 2, and 3 from form; 4 and 5 as 0/null)
            const costingQuery = `
                INSERT INTO efiling_files_costing (
                    file_id, 
                    budget_head_no, 
                    proposed_estimated_cost, 
                    contractor_premium, 
                    sanctioned_amount, 
                    revised_estimate_amount
                )
                VALUES ($1, $2, $3, $4, $5, $6)
            `;

            await client.query(costingQuery, [
                newFileId,
                budget_head_no || null,
                proposed_estimated_cost || 0,
                contractor_premium || 0,
                sanctioned_amount || 0, // Initially 0 or null as per your plan
                revised_estimate_amount || 0 // Initially 0 or null as per your plan
            ]);
        console.log('File created successfully:', result.rows[0]);
        
        if (work_request_id) {
            const wrId = parseInt(work_request_id, 10);
            if (!Number.isInteger(wrId) || wrId <= 0) {
                await client.query('ROLLBACK');
                return NextResponse.json({ error: 'Invalid work_request_id' }, { status: 400 });
            }
            const wrCheck = await client.query('SELECT id FROM public.work_requests WHERE id = $1', [wrId]);
            if (wrCheck.rows.length === 0) {
                await client.query('ROLLBACK');
                return NextResponse.json({ error: `Work request #${wrId} does not exist` }, { status: 400 });
            }
            await client.query(`
                INSERT INTO public.efiling_file_work_requests (file_id, work_request_id, seq_order, added_by)
                VALUES ($1, $2, 1, $3)
            `, [newFileId, wrId, createdBy]);
        }
        // Create notification if file is assigned to someone
        if (assigned_to && assigned_to !== createdBy) {
            try {
                await client.query(`
                    INSERT INTO efiling_notifications (
                        user_id, file_id, type, message, is_read, created_at
                    ) VALUES ($1, $2, $3, $4, $5, NOW())
                `, [
                    assigned_to,
                    result.rows[0].id,
                    'FILE_ASSIGNED',
                    `A new file "${subject}" has been assigned to you.`,
                    false
                ]);
                console.log('Notification created for assigned user:', assigned_to);
            } catch (notificationError) {
                console.error('Error creating notification:', notificationError);
            }
        }
        
        // Workflow system deprecated - files now use geographic routing
        // SLA can be managed at file level using efiling_files.sla_deadline directly if needed
        
        // Log the action
        try {
            await eFileActionLogger.logAction({
                entityId: result.rows[0].id.toString(),
                userId: createdBy.toString(),
                action: 'FILE_CREATED',
                entityType: 'efiling_file',
                details: { 
                    file_number: fileNumber, 
                    subject, 
                    category_id, 
                    department_id,
                    description: `File "${fileNumber}" created`
                }
            });
        } catch (logError) {
            console.error('Error logging action:', logError);
            // Don't fail the request if logging fails
        }
        await client.query('COMMIT');
            return NextResponse.json(result.rows[0], { status: 201 });

        } catch (innerError) {
            // Rollback if ANY of the above steps fail
            await client.query('ROLLBACK');
            throw innerError; 
        }

    } catch (error) {
        console.error('Database error:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    } finally {
        if (client) await client.release();
    }
}



// post ends here
export async function PUT(request) {
    const client = await connectToDatabase();
    
    try {
        const body = await request.json();
        
        console.log("\n================ [PUT FILE UPDATE START] ================");
        console.log("[1] Incoming Request Body:", body);

        const { 
            id, subject, category_id, file_type_id, department_id, status_id,
            priority, confidentiality_level, assigned_to, remarks 
        } = body;
        
        if (!id) {
            console.warn("❌ [PUT FILE UPDATE] Request rejected: File ID is missing");
            return NextResponse.json({ error: 'File ID is required' }, { status: 400 });
        }
        
        // Check if file exists
        const existing = await client.query(
            'SELECT * FROM efiling_files WHERE id = $1',
            [id]
        );
        
        if (existing.rows.length === 0) {
            console.warn(`❌ [PUT FILE UPDATE] File not found for ID: ${id}`);
            return NextResponse.json({ error: 'File not found' }, { status: 404 });
        }

        const existingRecord = existing.rows[0];
        console.log("[2] Existing DB Record:", {
            id: existingRecord.id,
            category_id: existingRecord.category_id,
            file_type_id: existingRecord.file_type_id
        });
        
        // Normalize IDs
        const parsedCategoryId = category_id !== undefined && category_id !== null && !isNaN(parseInt(category_id, 10)) ? parseInt(category_id, 10) : null;
        const parsedFileTypeId = file_type_id !== undefined && file_type_id !== null && !isNaN(parseInt(file_type_id, 10)) ? parseInt(file_type_id, 10) : null;

        // If category changed but file_type was not explicitly updated, reset file_type_id
        const categoryChanged = parsedCategoryId !== null && parsedCategoryId !== parseInt(existingRecord.category_id, 10);

        const effectiveCategoryId = parsedCategoryId !== null ? parsedCategoryId : parseInt(existingRecord.category_id, 10);

        // Explicit check: If parsedFileTypeId is provided (even when category changes), use parsedFileTypeId
        const effectiveFileTypeId = parsedFileTypeId !== null 
            ? parsedFileTypeId 
            : (categoryChanged ? null : parseInt(existingRecord.file_type_id, 10));

        console.log("[3] Parsed & Effective Values:", {
            incoming_category_id: category_id,
            parsedCategoryId,
            incoming_file_type_id: file_type_id,
            parsedFileTypeId,
            categoryChanged,
            effectiveCategoryId,
            effectiveFileTypeId
        });

        // Backend Validation: Ensure file_type belongs to category
        if (effectiveFileTypeId) {
            const ftCheck = await client.query(
                'SELECT category_id FROM efiling_file_types WHERE id = $1',
                [effectiveFileTypeId]
            );
            
            if (ftCheck.rows.length > 0) {
                const dbCatId = parseInt(ftCheck.rows[0].category_id, 10);
                console.log(`[4] Validation Check: FileType ID ${effectiveFileTypeId} belongs to DB Category ID ${dbCatId}`);
                if (dbCatId !== effectiveCategoryId) {
                    console.error(`❌ [PUT FILE UPDATE] Mismatch error: FileType ${effectiveFileTypeId} (Cat: ${dbCatId}) != Effective Cat ${effectiveCategoryId}`);
                    return NextResponse.json({ 
                        error: `Selected file type (ID: ${effectiveFileTypeId}) does not belong to category (ID: ${effectiveCategoryId}).` 
                    }, { status: 400 });
                }
            } else {
                console.warn(`⚠️ [PUT FILE UPDATE] FileType ID ${effectiveFileTypeId} was not found in efiling_file_types table.`);
            }
        } else {
            console.log("[4] Validation Skipped: effectiveFileTypeId is null");
        }

        const query = `
            UPDATE efiling_files 
            SET subject = COALESCE($2, subject),
                category_id = COALESCE($3, category_id),
                file_type_id = $4, -- Allow setting NULL or updating explicitly
                department_id = COALESCE($5, department_id),
                status_id = COALESCE($6, status_id),
                priority = COALESCE($7, priority),
                confidentiality_level = COALESCE($8, confidentiality_level),
                assigned_to = COALESCE($9, assigned_to),
                remarks = COALESCE($10, remarks),
                updated_at = CURRENT_TIMESTAMP
            WHERE id = $1
            RETURNING *
        `;
        
        const queryParams = [
            id, 
            subject ?? null, 
            effectiveCategoryId, 
            effectiveFileTypeId, 
            department_id ?? null, 
            status_id ?? null,
            priority ?? null, 
            confidentiality_level ?? null, 
            assigned_to ?? null, 
            remarks ?? null
        ];

        console.log("[5] SQL Query Parameters Sent to DB:", queryParams);

        const result = await client.query(query, queryParams);

        console.log("[6] SQL Execution Result (Updated DB Row):", {
            id: result.rows[0].id,
            category_id: result.rows[0].category_id,
            file_type_id: result.rows[0].file_type_id,
            updated_at: result.rows[0].updated_at
        });
        console.log("================ [PUT FILE UPDATE END] ================\n");

        // Notification logic
        if (assigned_to && assigned_to !== existingRecord.assigned_to && assigned_to !== existingRecord.created_by) {
            try {
                await client.query(`
                    INSERT INTO efiling_notifications (
                        user_id, file_id, type, message, is_read, created_at
                    ) VALUES ($1, $2, $3, $4, $5, NOW())
                `, [
                    assigned_to,
                    id,
                    'FILE_ASSIGNED',
                    `File "${result.rows[0].subject || existingRecord.subject}" has been assigned to you.`,
                    false
                ]);
            } catch (notificationError) {
                console.error('Error creating notification:', notificationError);
            }
        }

        // Logging action
        try {
            await eFileActionLogger.logAction({
                entityId: id.toString(),
                userId: result.rows[0].created_by?.toString() || 'unknown',
                action: 'FILE_UPDATED',
                entityType: 'efiling_file',
                details: { 
                    file_number: result.rows[0].file_number, 
                    changes: body,
                    description: `File "${result.rows[0].file_number}" updated`
                }
            });
        } catch (logError) {
            console.error('Error logging action:', logError);
        }
        
        return NextResponse.json(result.rows[0]);
    } catch (error) {
        console.error('Database error in PUT /api/efiling/files/[id]:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    } finally {
        if (client) await client.release();
    }
}

export async function DELETE(request) {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    
    if (!id) {
        return NextResponse.json({ error: 'File ID is required' }, { status: 400 });
    }
    
    const client = await connectToDatabase();
    
    try {
        // Admin-only hard delete with full cleanup (mirror of /efiling/files/[id])
        const session = await auth();
        if (!session?.user?.role || ![1, 2].includes(parseInt(session.user.role))) {
            return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
        }

        // Check if file exists first
        const existing = await client.query('SELECT id, file_number, created_by FROM efiling_files WHERE id = $1', [id]);
        if (existing.rows.length === 0) {
            return NextResponse.json({ error: 'File not found' }, { status: 404 });
        }

        await client.query('BEGIN');

        // Non-cascading dependencies (defensive cleanup)
        await client.query('DELETE FROM efiling_document_comments WHERE file_id = $1', [id]);
        await client.query('DELETE FROM efiling_user_actions WHERE file_id::text = $1::text', [String(id)]);
        await client.query('DELETE FROM efiling_file_attachments WHERE file_id = $1', [String(id)]);
        await client.query('DELETE FROM efiling_documents WHERE file_id = $1', [id]);
        await client.query('DELETE FROM efiling_document_pages WHERE file_id = $1', [id]);
        await client.query('DELETE FROM efiling_document_signatures WHERE file_id = $1', [id]);
        await client.query('DELETE FROM efiling_file_movements WHERE file_id = $1', [id]);
        await client.query('DELETE FROM efiling_notifications WHERE file_id = $1', [id]);
        await client.query('DELETE FROM efiling_signatures WHERE file_id = $1', [id]);

        // Finally delete the file
        await client.query('DELETE FROM efiling_files WHERE id = $1', [id]);

        await client.query('COMMIT');

        // Log action (best-effort)
        try {
            await eFileActionLogger.logAction({
                entityId: String(id),
                userId: existing.rows[0].created_by?.toString() || 'unknown',
                action: 'FILE_DELETED',
                entityType: 'efiling_file',
                details: {
                    file_number: existing.rows[0].file_number,
                    description: `File "${existing.rows[0].file_number}" deleted (hard delete)`
                }
            });
        } catch (logError) {
            console.error('Error logging action:', logError);
        }

        return NextResponse.json({ success: true, message: 'File and related data deleted successfully' });
    } catch (error) {
        console.error('Database error:', error);
        try { await client.query('ROLLBACK'); } catch {}
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    } finally {
        if (client) await client.release();
    }
}  