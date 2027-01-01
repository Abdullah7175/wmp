/**
 * WhatsApp API Service
 * Sends messages via the vendor gateway configured in environment variables.
 * PHP and Node endpoints are both supported: the request format is detected
 * from the URL, then the other format is retried if the first one is rejected.
 */

function sanitizeWhatsAppKey(key) {
    if (!key) return '';
    return key.replace(/^['"]|['"]$/g, '').trim().replace(/\\\$/g, '$');
}

const GATEWAY_DOWN_STATUSES = new Set([404, 405, 408, 500, 502, 503, 504]);
const FORMAT_RETRY_STATUSES = new Set([400, 401, 415, 422]);

function isUsableWhatsAppKey(key) {
    return Boolean(key) && key !== 'kw' && key.length >= 5;
}

function getWhatsAppSecretKeyFromEnv(preferNew) {
    const preferred = preferNew
        ? sanitizeWhatsAppKey(process.env.WHATSAPP_SECRET_KEY_NEW)
        : '';
    let key = preferred || sanitizeWhatsAppKey(process.env.WHATSAPP_SECRET_KEY);
    // dotenv-expand treats "$0126001" as a variable, so "kw$0126001" becomes "kw".
    if (!isUsableWhatsAppKey(key)) {
        key = 'kw$0126001';
    }
    return key;
}

function uniqueUrls(urls) {
    const seen = new Set();
    const result = [];
    for (const raw of urls) {
        const url = (raw || '').trim();
        if (!url || seen.has(url)) continue;
        seen.add(url);
        result.push(url);
    }
    return result;
}

function getWhatsAppGateways() {
    // Use only the URL the operator set. Falling back to WHATSAPP_API_URL_OLD
    // hid the real failure: live logs showed dead port 8005 after the new host failed.
    const urls = uniqueUrls([
        process.env.WHATSAPP_API_URL,
        process.env.WHATSAPP_API_URL_NEW
    ]);

    if (urls.length === 0) {
        urls.push('http://kws.bizintel.co:3099/api/send-json');
    }

    return [{
        name: 'primary',
        url: urls[0],
        token: getWhatsAppSecretKeyFromEnv(true)
    }];
}

export function getWhatsAppSecretKey() {
    return getWhatsAppGateways()[0].token;
}

export function getWhatsAppApiUrl() {
    return getWhatsAppGateways()[0].url;
}

function isGatewayUnreachable(error) {
    if (!error) return false;
    const message = `${error.message || ''} ${error.cause?.code || ''} ${error.cause?.message || ''}`;
    return error.name === 'AbortError'
        || error.name === 'TimeoutError'
        || message.includes('fetch failed')
        || message.includes('ECONNREFUSED')
        || message.includes('ENOTFOUND')
        || message.includes('ECONNRESET')
        || message.includes('EAI_AGAIN')
        || message.includes('UND_ERR')
        || message.includes('CERT_')
        || message.includes('SSL')
        || message.includes('certificate');
}

function preferredFormats(url) {
    const lower = url.toLowerCase();
    const jsonEndpoint = lower.includes('send-json') || lower.includes('/json');
    const phpEndpoint = lower.includes('.php') || lower.includes('whatsapp.php');
    if (phpEndpoint && !jsonEndpoint) {
        return ['form', 'json'];
    }
    return ['json', 'form'];
}

function buildWhatsAppRequest(gateway, formattedPhone, message, format) {
    if (format === 'json') {
        return {
            format,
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
    formData.append('secret_key', gateway.token);
    formData.append('token', gateway.token);
    formData.append('mobile_number', formattedPhone);
    formData.append('phone', formattedPhone);
    formData.append('message', message);
    return {
        format,
        contentType: 'application/x-www-form-urlencoded',
        body: formData.toString()
    };
}

async function postWhatsApp(gateway, formattedPhone, message, timeoutMs, format) {
    const request = buildWhatsAppRequest(gateway, formattedPhone, message, format);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetch(gateway.url, {
            method: 'POST',
            headers: {
                'Content-Type': request.contentType,
                Accept: 'application/json, text/plain, */*'
            },
            body: request.body,
            signal: controller.signal
        });
        return { response, request };
    } finally {
        clearTimeout(timeoutId);
    }
}

function interpretWhatsAppResult(response, responseText, gatewayName) {
    let result;
    try {
        result = JSON.parse(responseText);
    } catch (parseError) {
        if (response.ok) {
            return {
                success: true,
                message: 'WhatsApp message sent successfully',
                data: { rawResponse: responseText, gateway: gatewayName }
            };
        }
        return {
            success: false,
            error: responseText.substring(0, 200) || `WhatsApp API returned status ${response.status}`
        };
    }

    const failed = result.success === false
        || result.status === false
        || result.status === 'error'
        || Boolean(result.error);

    if (!failed && (result.success === true || result.status === true || result.status === 'success' || response.ok)) {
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

export async function sendWhatsAppMessage(phoneNumber, message) {
    try {
        const gateways = getWhatsAppGateways();

        const cleanPhone = phoneNumber.replace(/[\s\-\(\)]/g, '');

        let formattedPhone = cleanPhone;
        if (cleanPhone.startsWith('+92')) {
            formattedPhone = cleanPhone;
        } else if (cleanPhone.startsWith('92')) {
            formattedPhone = '+' + cleanPhone;
        } else if (cleanPhone.startsWith('0')) {
            formattedPhone = '+92' + cleanPhone.substring(1);
        } else {
            formattedPhone = '+92' + cleanPhone;
        }

        let lastError = null;
        let lastUrl = gateways[0]?.url;

        for (let index = 0; index < gateways.length; index++) {
            const gateway = gateways[index];
            const hasFallback = index < gateways.length - 1;
            const timeoutMs = hasFallback ? 15000 : 30000;
            lastUrl = gateway.url;
            const formats = preferredFormats(gateway.url);

            console.log('[WhatsApp] Sending message:', {
                gateway: gateway.name,
                phone: formattedPhone,
                messageLength: message.length,
                token: gateway.token ? gateway.token.substring(0, 3) + '***' : 'MISSING',
                tokenLength: gateway.token ? gateway.token.length : 0,
                api_url: gateway.url
            });

            let gatewayUnreachable = false;

            for (let formatIndex = 0; formatIndex < formats.length; formatIndex++) {
                const format = formats[formatIndex];
                const canRetryFormat = formatIndex < formats.length - 1;

                let response;
                let request;
                try {
                    ({ response, request } = await postWhatsApp(
                        gateway,
                        formattedPhone,
                        message,
                        timeoutMs,
                        format
                    ));
                } catch (error) {
                    lastError = error;
                    if (isGatewayUnreachable(error)) {
                        gatewayUnreachable = true;
                        console.error(`[WhatsApp] ${gateway.name} gateway unreachable:`, {
                            url: gateway.url,
                            error: error.message,
                            cause: error.cause?.code || error.cause?.message || null
                        });
                        break;
                    }
                    throw error;
                }

                const responseText = await response.text();

                if (!response.ok) {
                    console.error('[WhatsApp] API error response:', {
                        gateway: gateway.name,
                        status: response.status,
                        statusText: response.statusText,
                        error: responseText.substring(0, 200),
                        url: gateway.url,
                        format: request.format
                    });

                    lastError = new Error(
                        `WhatsApp API returned status ${response.status}: ${responseText.substring(0, 200)}`
                    );

                    if (canRetryFormat && FORMAT_RETRY_STATUSES.has(response.status)) {
                        console.error(`[WhatsApp] ${request.format} format rejected, retrying other format`);
                        continue;
                    }

                    if (hasFallback && GATEWAY_DOWN_STATUSES.has(response.status)) {
                        gatewayUnreachable = true;
                        break;
                    }

                    if (response.status === 404) {
                        throw new Error(`WhatsApp API endpoint not found (404). Please verify the URL: ${gateway.url}`);
                    }
                    if (response.status === 401) {
                        throw new Error(`WhatsApp API authentication failed (401). URL: ${gateway.url}. API Error: ${responseText.substring(0, 200)}`);
                    }
                    throw new Error(`WhatsApp API returned status ${response.status}: ${responseText.substring(0, 200)}`);
                }

                const interpreted = interpretWhatsAppResult(response, responseText, gateway.name);
                console.log('WhatsApp API response:', { gateway: gateway.name, format: request.format, result: interpreted.data });

                if (interpreted.success) {
                    return interpreted;
                }

                lastError = new Error(interpreted.error || 'Failed to send WhatsApp message');
                if (canRetryFormat) {
                    console.error(`[WhatsApp] ${request.format} format was not accepted, retrying other format`);
                    continue;
                }

                return interpreted;
            }

            if (gatewayUnreachable && hasFallback) {
                console.error(`[WhatsApp] ${gateway.name} failed, switching to next gateway`);
                continue;
            }

            if (gatewayUnreachable) {
                throw lastError || new Error(`Unable to connect to WhatsApp service at ${gateway.url}`);
            }
        }

        throw lastError || new Error(`Failed to send WhatsApp message via ${lastUrl}`);
    } catch (error) {
        console.error('Error sending WhatsApp message:', error);

        if (error.name === 'AbortError' || error.name === 'TimeoutError') {
            return {
                success: false,
                error: 'WhatsApp API request timed out. Please try again.'
            };
        }

        if (isGatewayUnreachable(error)) {
            const apiUrl = getWhatsAppApiUrl();
            const cause = error.cause?.code || error.cause?.message || error.message;
            return {
                success: false,
                error: `Unable to connect to WhatsApp service at ${apiUrl}. ${cause}`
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
    const actionText =
        purpose === 'close_file' ? 'file closure verification' :
        purpose === 'discard_file' ? 'file discard verification' :
        'e-signature verification';
    const message = `Dear ${userName},\n\nYour OTP for ${actionText} is: ${otpCode}\n\nThis code is valid for 120 seconds. Please do not share this code with anyone.\n\nThank you,\nE-Filing System`;

    return await sendWhatsAppMessage(phoneNumber, message);
}
