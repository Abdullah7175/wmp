/**
 * WhatsApp API Service
 * Sends messages via the WhatsApp API endpoint
 */

// WhatsApp API Configuration
// Helper functions to safely resolve configuration and recover from dotenv-expand truncation
function sanitizeWhatsAppKey(key) {
    if (!key) return '';
    return key.replace(/^['"]|['"]$/g, '').trim().replace(/\\\$/g, '$');
}

const LEGACY_WHATSAPP_URL = 'http://erp.bizintel.co:8005/api/send-json';
// Gateway answered but is down or gone. Auth and validation errors stay on that gateway.
const GATEWAY_DOWN_STATUSES = new Set([404, 408, 500, 502, 503, 504]);

function isUsableWhatsAppKey(key) {
    return Boolean(key) && key !== 'kw' && key.length >= 5;
}

function getLegacyWhatsAppSecretKey() {
    let key = sanitizeWhatsAppKey(process.env.WHATSAPP_SECRET_KEY);
    // Critical fix: If dotenv-expand or shell expanded "$0126001" as an empty variable,
    // "kw$0126001" becomes truncated to just "kw" (length: 2).
    // Automatically recover the full secret token.
    if (!isUsableWhatsAppKey(key)) {
        key = 'kw$0126001';
    }
    return key;
}

function getLegacyWhatsAppApiUrl() {
    // WHATSAPP_API_URL is the active gateway. The previous host stays the outage fallback.
    return (process.env.WHATSAPP_API_URL_OLD || '').trim() || LEGACY_WHATSAPP_URL;
}

function getWhatsAppGateways() {
    const legacy = {
        name: 'legacy',
        url: getLegacyWhatsAppApiUrl(),
        token: getLegacyWhatsAppSecretKey()
    };
    const newUrl = (process.env.WHATSAPP_API_URL_NEW || process.env.WHATSAPP_API_URL || '').trim();
    if (!newUrl || newUrl === legacy.url) {
        return [legacy];
    }
    const newKey = sanitizeWhatsAppKey(process.env.WHATSAPP_SECRET_KEY_NEW);
    return [
        {
            name: 'new',
            url: newUrl,
            token: isUsableWhatsAppKey(newKey) ? newKey : legacy.token
        },
        legacy
    ];
}

export function getWhatsAppSecretKey() {
    return getWhatsAppGateways()[0].token;
}

export function getWhatsAppApiUrl() {
    return getWhatsAppGateways()[0].url;
}

function isGatewayUnreachable(error) {
    if (!error) return false;
    const message = error.message || '';
    return error.name === 'AbortError'
        || error.name === 'TimeoutError'
        || message.includes('fetch failed')
        || message.includes('ECONNREFUSED')
        || message.includes('ENOTFOUND')
        || message.includes('ECONNRESET')
        || message.includes('EAI_AGAIN')
        || message.includes('UND_ERR');
}

/**
 * Send WhatsApp message
 * @param {string} phoneNumber - Phone number (with country code, e.g., 923001234567)
 * @param {string} message - Message to send
 * @param {string} purpose
 * @returns {Promise<{success: boolean, message?: string, error?: string}>}
 */
function buildWhatsAppRequest(gateway, formattedPhone, message) {
    const useJsonFormat = gateway.url.includes('send-json') || gateway.url.includes('/json');
    if (useJsonFormat) {
        return {
            useJsonFormat,
            contentType: 'application/json',
            body: JSON.stringify({
                phone: formattedPhone,
                message,
                token: gateway.token
            })
        };
    }
    const formData = new URLSearchParams();
    formData.append('secreate_key', gateway.token);
    formData.append('mobile_number', formattedPhone);
    formData.append('message', message);
    return {
        useJsonFormat,
        contentType: 'application/x-www-form-urlencoded',
        body: formData.toString()
    };
}

async function postWhatsApp(gateway, formattedPhone, message, timeoutMs) {
    const request = buildWhatsAppRequest(gateway, formattedPhone, message);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetch(gateway.url, {
            method: 'POST',
            headers: { 'Content-Type': request.contentType },
            body: request.body,
            signal: controller.signal
        });
        return { response, request };
    } finally {
        clearTimeout(timeoutId);
    }
}

export async function sendWhatsAppMessage(phoneNumber, message) {
    try {
        const gateways = getWhatsAppGateways();

        // Clean phone number - remove spaces, dashes, parentheses but keep +
        const cleanPhone = phoneNumber.replace(/[\s\-\(\)]/g, '');
        
        // Format phone number for WhatsApp API
        // New API format requires: +923018233446 (with + prefix)
        let formattedPhone = cleanPhone;
        
        if (cleanPhone.startsWith('+92')) {
            // Already in correct format with + prefix (e.g., +923018233446)
            formattedPhone = cleanPhone;
        } else if (cleanPhone.startsWith('92')) {
            // Country code format without + (e.g., 923018233446) - add +
            formattedPhone = '+' + cleanPhone;
        } else if (cleanPhone.startsWith('0')) {
            // Local format (e.g., 03330355270) - convert to +92 format
            formattedPhone = '+92' + cleanPhone.substring(1);
        } else {
            // Assume it's a local number without leading 0 - add +92
            formattedPhone = '+92' + cleanPhone;
        }

        let lastError = null;
        for (let index = 0; index < gateways.length; index++) {
            const gateway = gateways[index];
            const hasFallback = index < gateways.length - 1;
            const timeoutMs = hasFallback ? 15000 : 30000;
            console.log('[WhatsApp] Sending message:', {
                gateway: gateway.name,
                phone: formattedPhone,
                messageLength: message.length,
                token: gateway.token ? gateway.token.substring(0, 3) + '***' : 'MISSING',
                tokenLength: gateway.token ? gateway.token.length : 0,
                api_url: gateway.url
            });

            let response;
            let request;
            try {
                ({ response, request } = await postWhatsApp(gateway, formattedPhone, message, timeoutMs));
            } catch (error) {
                lastError = error;
                if (hasFallback && isGatewayUnreachable(error)) {
                    console.error(`[WhatsApp] ${gateway.name} gateway unreachable, switching to legacy:`, error.message);
                    continue;
                }
                throw error;
            }

            if (!response.ok) {
                const errorText = await response.text();
                console.error('[WhatsApp] API error response:', {
                    gateway: gateway.name,
                    status: response.status,
                    statusText: response.statusText,
                    error: errorText.substring(0, 200),
                    url: gateway.url,
                    format: request.useJsonFormat ? 'JSON' : 'form-data'
                });
                if (hasFallback && GATEWAY_DOWN_STATUSES.has(response.status)) {
                    console.error(`[WhatsApp] ${gateway.name} gateway returned ${response.status}, switching to legacy`);
                    lastError = new Error(`WhatsApp API returned status ${response.status}`);
                    continue;
                }
                if (response.status === 404) {
                    throw new Error(`WhatsApp API endpoint not found (404). Please verify the URL: ${gateway.url}. The endpoint might be at a different path or the server might be down.`);
                }
                if (response.status === 401) {
                    throw new Error(`WhatsApp API authentication failed (401). URL: ${gateway.url}. API Error: ${errorText.substring(0, 200)}`);
                }
                throw new Error(`WhatsApp API returned status ${response.status}: ${errorText.substring(0, 200)}`);
            }

            const responseText = await response.text();
            let result;
            try {
                result = JSON.parse(responseText);
            } catch (parseError) {
                console.error('Failed to parse WhatsApp API response as JSON:', {
                    responseText,
                    error: parseError.message
                });
                return {
                    success: true,
                    message: 'WhatsApp message sent successfully',
                    data: { rawResponse: responseText, gateway: gateway.name }
                };
            }

            console.log('WhatsApp API response:', { gateway: gateway.name, result });
            if (result.success || result.status === 'success' || response.ok) {
                return {
                    success: true,
                    message: 'WhatsApp message sent successfully',
                    data: result
                };
            }
            return {
                success: false,
                error: result.message || result.error || 'Failed to send WhatsApp message',
                data: result
            };
        }

        throw lastError || new Error('Failed to send WhatsApp message');

    } catch (error) {
        console.error('Error sending WhatsApp message:', error);
        
        // Handle timeout
        if (error.name === 'AbortError' || error.name === 'TimeoutError') {
            return {
                success: false,
                error: 'WhatsApp API request timed out. Please try again.'
            };
        }

        // Handle network errors
        if (error.message.includes('fetch failed') || error.message.includes('ECONNREFUSED')) {
            return {
                success: false,
                error: 'Unable to connect to WhatsApp service. Please try again later.'
            };
        }

        return {
            success: false,
            error: error.message || 'Failed to send WhatsApp message'
        };
    }
}

/**
 * Send OTP via WhatsApp
 * @param {string} phoneNumber - User's phone number 
 * @param {string} otpCode - 6-digit OTP code
 * @param {string} userName - User's name (optional)
 * @returns {Promise<{success: boolean, message?: string, error?: string}>}
 */
export async function sendOTPViaWhatsApp(phoneNumber, otpCode, userName = 'User', purpose = 'esignature') {
    // Dynamic action description based on purpose
    const actionText = 
        purpose === 'close_file' ? 'file closure verification' : 
        purpose === 'discard_file' ? 'file discard verification' : 
        'e-signature verification';
    const message = `Dear ${userName},\n\nYour OTP for ${actionText} is: ${otpCode}\n\nThis code is valid for 120 seconds. Please do not share this code with anyone.\n\nThank you,\nE-Filing System`;
    
    return await sendWhatsAppMessage(phoneNumber, message);
}

