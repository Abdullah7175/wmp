/**
 * Work-completion certificate gate for marking files forward.
 * The role flag is stored on efiling_roles.require_completion_certificate.
 * If that flag is missing (column not migrated yet), DIR_CIA keeps the old rule.
 */

export function isTruthyFlag(value) {
    return value === true || value === 't' || value === 'true' || value === 1 || value === '1';
}

export function roleRequiresCompletionCertificate({ requireCompletionCertificate, roleCode } = {}) {
    if (requireCompletionCertificate !== undefined && requireCompletionCertificate !== null && requireCompletionCertificate !== '') {
        return isTruthyFlag(requireCompletionCertificate);
    }
    return String(roleCode || '').toUpperCase() === 'DIR_CIA';
}

export function getCompletionCertificateBlock({ workRequestIds, workCertificates, isWorkRelated } = {}) {
    const ids = Array.from(
        new Set((workRequestIds || []).map((id) => Number(id)).filter(Boolean))
    );
    const certificates = Array.isArray(workCertificates) ? workCertificates : [];

    if (ids.length > 0) {
        const missingIds = ids.filter(
            (wrId) => !certificates.some((cert) => String(cert.work_request_id) === String(wrId))
        );
        if (missingIds.length > 0) {
            return {
                blocked: true,
                missingIds,
                message: `Completion certificate is required before marking this file forward. Missing certificate for request ID(s): ${missingIds.join(', ')}.`,
            };
        }
        return { blocked: false, missingIds: [], message: null };
    }

    if (isWorkRelated && certificates.length === 0) {
        return {
            blocked: true,
            missingIds: [],
            message: 'Completion certificate is required on work related files before marking forward.',
        };
    }

    return { blocked: false, missingIds: [], message: null };
}

async function hasCompletionCertificateColumn(client) {
    const result = await client.query(`
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'efiling_roles'
          AND column_name = 'require_completion_certificate'
        LIMIT 1
    `);
    return result.rows.length > 0;
}

export async function getRoleRequiresCompletionCertificate(client, { roleId, roleCode } = {}) {
    if (roleId) {
        try {
            const columnExists = await hasCompletionCertificateColumn(client);
            if (columnExists) {
                const result = await client.query(
                    `SELECT require_completion_certificate
                     FROM efiling_roles
                     WHERE id = $1`,
                    [roleId]
                );
                if (result.rows[0] && result.rows[0].require_completion_certificate !== undefined) {
                    return isTruthyFlag(result.rows[0].require_completion_certificate);
                }
            }
        } catch (error) {
            console.warn('Could not read require_completion_certificate:', error.message);
        }
    }

    return String(roleCode || '').toUpperCase() === 'DIR_CIA';
}

export async function checkFileCompletionCertificates(client, fileId) {
    const workRes = await client.query(
        `SELECT work_request_id
         FROM efiling_file_work_requests
         WHERE file_id = $1
         ORDER BY seq_order ASC, id ASC`,
        [fileId]
    );
    const workRequestIds = workRes.rows
        .map((row) => Number(row.work_request_id))
        .filter(Boolean);

    const typeRes = await client.query(
        `SELECT COALESCE(t.is_work_related, false) AS is_work_related
         FROM efiling_files f
         LEFT JOIN efiling_file_types t ON t.id = f.file_type_id
         WHERE f.id = $1`,
        [fileId]
    );
    const isWorkRelated = Boolean(
        workRequestIds.length > 0 || typeRes.rows[0]?.is_work_related
    );

    let workCertificates = [];
    if (workRequestIds.length > 0) {
        const certRes = await client.query(
            `SELECT work_request_id
             FROM images
             WHERE work_request_id = ANY($1::int[])
               AND is_certificate = true`,
            [workRequestIds]
        );
        workCertificates = certRes.rows;
    }

    return getCompletionCertificateBlock({
        workRequestIds,
        workCertificates,
        isWorkRelated,
    });
}
