const { neon } = require('@neondatabase/serverless');
const cloudinary = require('cloudinary').v2;

cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET
});

exports.handler = async (event) => {
    // 1. Setup CORS Headers
    const headers = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Content-Type': 'application/json'
    };

    // Handle Preflight Requests
    if (event.httpMethod === 'OPTIONS') {
        return { statusCode: 200, headers, body: 'OK' };
    }

    try {
        // 2. Environment Variables Check
        if (!process.env.DATABASE_URL) {
            console.error("Missing DATABASE_URL");
            return { 
                statusCode: 500, 
                headers, 
                body: JSON.stringify({ error: "DATABASE_URL missing in environment variables" }) 
            };
        }
        
        const sql = neon(process.env.DATABASE_URL);
        const body = event.body ? JSON.parse(event.body) : {};

       // --- 3. AUTHENTICATION LOGIC ---
const authHeader = event.headers.authorization || '';
const userKey = authHeader.replace('Bearer ', '').trim().toLowerCase();
const masterKey = (process.env.MASTER_SECURITY_KEY || '').trim().toLowerCase();

let role = "";

// If the key matches exactly, they are the President/Admin
if (userKey === masterKey) {
    role = "President"; 
} else if (userKey.includes('sec')) {
    role = "Secretary";
} else if (userKey.includes('pro')) {
    role = "PRO";
}

        // 4. Handle POST Requests (Registration & Actions)
        if (event.httpMethod === 'POST') {
            
            // --- REGISTRATION ---
            if (body.action === 'register' || body.action === 'teachers_reg') {
                let finalImageUrl = "https://via.placeholder.com/300?text=No+Receipt+Uploaded";

                // Upload to Cloudinary if image exists
                if (body.image && body.image.length > 100) { 
                    try {
                        const uploadResult = await cloudinary.uploader.upload(body.image, {
                            folder: 'napps_receipts',
                            resource_type: 'auto'
                        });
                        finalImageUrl = uploadResult.secure_url;
                    } catch (uploadErr) {
                        console.error("Cloudinary Error:", uploadErr);
                        // We continue even if image fails, using the placeholder
                    }
                }

                // Insert into Neon Database
                if (body.action === 'register') {
                    await sql`
                        INSERT INTO schools (name, owner_name, whatsapp, location, receipt_url, status)
                        VALUES (${body.schName}, ${body.name}, ${body.whatsapp}, ${body.lga}, ${finalImageUrl}, 'pending')
                    `;
                } else {
                    await sql`
                        INSERT INTO teachers (full_name, whatsapp, email, qualification, receipt_url, status)
                        VALUES (${body.name}, ${body.whatsapp}, ${body.email}, ${body.qual}, ${finalImageUrl}, 'pending')
                    `;
                }
                return { statusCode: 200, headers, body: JSON.stringify({ success: true }) };
            }

            // --- LOGIN ---
            if (body.action === 'login') {
                return role !== "" 
                    ? { statusCode: 200, headers, body: JSON.stringify({ success: true, role: role }) } 
                    : { statusCode: 401, headers, body: JSON.stringify({ error: "Invalid Key" }) };
            }

            // --- VERIFY ---
            if (body.action === 'verify') {
                if (role === "") {
                    return { statusCode: 401, headers, body: JSON.stringify({ error: 'Unauthorized' }) };
                }
                
                const table = body.type === 'schools' ? 'schools' : 'teachers';
                const prefix = body.type === 'schools' ? 'S' : 'T';
                const regId = `NAPPS-OG-${prefix}${Math.floor(1000 + Math.random() * 9000)}`;
                
                // FIXED: Template literal with backticks
                await sql.unsafe(`UPDATE ${table} SET status = 'verified', registry_id = $1 WHERE id = $2`, [regId, body.id]);
                
                return { statusCode: 200, headers, body: JSON.stringify({ success: true, registry_id: regId }) };
            }
        }

        // 5. Handle GET Requests (Fetch Dashboard Data)
        if (event.httpMethod === 'GET') {
            if (role === "") {
                return { statusCode: 401, headers, body: JSON.stringify({ error: 'Unauthorized' }) };
            }
            
            const type = (event.queryStringParameters && event.queryStringParameters.type) || 'schools';
            const table = type === 'teachers' ? 'teachers' : 'schools';
            
            // FIXED: Template literal with backticks
            const data = await sql.unsafe(`SELECT * FROM ${table} ORDER BY created_at DESC`);
            
            return { statusCode: 200, headers, body: JSON.stringify(data || []) };
        }

        // Fallback for unhandled routes
        return { statusCode: 400, headers, body: JSON.stringify({ error: "Bad Request" }) };

    } catch (err) {
        console.error("Critical Function Error:", err);
        return { 
            statusCode: 500, 
            headers, 
            body: JSON.stringify({ 
                success: false, 
                error: err.message || "An internal server error occurred"
            }) 
        };
    }
};