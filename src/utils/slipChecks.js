// Checks on what was read from a bank slip, used by the daily screen and the history.

/** The name people know a branch by. Spareparts sessions belong to the branch that sent them. */
export const getSbuLabel = (session) => {
    const sbu = session.sbu || 'harbour';
    if (sbu === 'spareparts') {
        const auditor = String(session.auditor_id || '').toLowerCase();
        if (auditor.includes('harbour')) return 'Harbour Spareparts';
        if (auditor.includes('central')) return 'Central Spareparts';
        return 'Spareparts';
    }
    if (sbu === 'airport') return 'Airport';
    return sbu.charAt(0).toUpperCase() + sbu.slice(1);
};

export const validateAccount = (sbu, methodId, extractedAcc, allowedAccounts) => {
    const normalizedMethod = methodId.startsWith('credit_') ? 'credit' : (methodId.startsWith('cancel_') ? 'cancel' : methodId);
    const branchAccounts = (allowedAccounts || {})[sbu?.toLowerCase() || 'harbour'];
    if (!branchAccounts) return { isValid: true, allowed: [] };
    const allowed = branchAccounts[normalizedMethod] || [];
    if (!allowed || allowed.length === 0) return { isValid: true, allowed: [] };

    if (!extractedAcc) {
        return {
            isValid: false,
            reason: "No account number found on slip",
            extracted: "None",
            bestMatch: null,
            similarity: 0,
            allowed: allowed
        };
    }

    const cleanExtracted = String(extractedAcc).replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
    if (cleanExtracted.length < 5) {
        return {
            isValid: false,
            reason: `Account number too short: "${extractedAcc}"`,
            extracted: extractedAcc,
            bestMatch: null,
            similarity: 0,
            allowed: allowed
        };
    }

    const getLevenshteinDistance = (a, b) => {
        const matrix = [];
        for (let i = 0; i <= b.length; i++) matrix[i] = [i];
        for (let j = 0; j <= a.length; j++) matrix[0][j] = j;
        for (let i = 1; i <= b.length; i++) {
            for (let j = 1; j <= a.length; j++) {
                if (b.charAt(i - 1) === a.charAt(j - 1)) {
                    matrix[i][j] = matrix[i - 1][j - 1];
                } else {
                    matrix[i][j] = Math.min(
                        matrix[i - 1][j - 1] + 1, // substitution
                        matrix[i][j - 1] + 1,     // insertion
                        matrix[i - 1][j] + 1      // deletion
                    );
                }
            }
        }
        return matrix[b.length][a.length];
    };

    // Calculate matches and find the best match
    let bestMatch = allowed[0];
    let highestSimilarity = 0;
    let exactMatchAcc = null;
    let fuzzyMatchAcc = null;
    let fuzzySimilarity = 0;

    for (const acc of allowed) {
        const cleanAcc = String(acc).replace(/[^a-zA-Z0-9]/g, '').toLowerCase();

        // Check exact match
        if (cleanExtracted === cleanAcc ||
            cleanExtracted.endsWith(cleanAcc) ||
            cleanAcc.endsWith(cleanExtracted) ||
            cleanExtracted.includes(cleanAcc) ||
            cleanAcc.includes(cleanExtracted)) {
            exactMatchAcc = acc;
            highestSimilarity = 100;
            bestMatch = acc;
            break;
        }

        // Calculate similarity
        if (cleanAcc.length >= 5 && cleanExtracted.length >= 5) {
            const distance = getLevenshteinDistance(cleanAcc, cleanExtracted);
            const similarity = Math.round((1 - distance / Math.max(cleanAcc.length, cleanExtracted.length)) * 100);
            if (similarity > highestSimilarity) {
                highestSimilarity = similarity;
                bestMatch = acc;
            }
            if (similarity >= 80 && !fuzzyMatchAcc) {
                fuzzyMatchAcc = acc;
                fuzzySimilarity = similarity;
            }
        }
    }

    if (exactMatchAcc) {
        return { isValid: true, account: exactMatchAcc, isFuzzy: false, allowed, bestMatch, similarity: 100 };
    }

    if (fuzzyMatchAcc) {
        return { isValid: true, account: fuzzyMatchAcc, isFuzzy: true, similarity: fuzzySimilarity, allowed, bestMatch };
    }

    return {
        isValid: false,
        reason: `Invalid account: "${extractedAcc}"`,
        extracted: extractedAcc,
        bestMatch: bestMatch,
        similarity: highestSimilarity,
        allowed: allowed
    };
};

export const validateCancelSlips = (files, cancelRowCount) => {
    if (cancelRowCount === 0) {
        return { isValid: true };
    }
    if (!files || files.length === 0) {
        return { isValid: false, reason: "Awaiting evidence documents" };
    }

    // Validate each document individually first (check if vehicle number is missing)
    for (let i = 0; i < files.length; i++) {
        const doc = files[i];
        if (doc.vehicleNo === null || doc.vehicleNo === undefined || String(doc.vehicleNo).trim() === '') {
            if (doc.extractedAmount !== undefined) {
                return {
                    isValid: false,
                    reason: `Vehicle number missing on Document ${i + 1}`
                };
            }
        }
    }

    const expectedCount = 2 * cancelRowCount;
    if (files.length < expectedCount) {
        return { isValid: false, reason: `Upload incomplete: Uploaded ${files.length}/${expectedCount} documents (Each cancel entry requires 2 matching slips)` };
    }
    if (files.length > expectedCount) {
        return { isValid: false, reason: `Too many documents: Uploaded ${files.length}/${expectedCount} (expected exactly 2 slips per cancel entry)` };
    }

    // If we have exactly 2 documents (most common case)
    if (files.length === 2) {
        const doc1 = files[0];
        const doc2 = files[1];

        const amt1 = doc1.extractedAmount;
        const amt2 = doc2.extractedAmount;
        const veh1 = String(doc1.vehicleNo || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
        const veh2 = String(doc2.vehicleNo || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
        const ref1 = String(doc1.referenceNo || '').trim().toLowerCase();
        const ref2 = String(doc2.referenceNo || '').trim().toLowerCase();

        if (amt1 !== amt2) {
            return {
                isValid: false,
                reason: `Amount mismatch: Document 1 shows LKR ${amt1?.toLocaleString()} but Document 2 shows LKR ${amt2?.toLocaleString()}`
            };
        }

        if (veh1 !== veh2) {
            return {
                isValid: false,
                reason: `Vehicle number mismatch: Document 1 shows "${doc1.vehicleNo || 'Missing'}" but Document 2 shows "${doc2.vehicleNo || 'Missing'}"`
            };
        }
        
        const date1 = String(doc1.date || '').trim();
        const date2 = String(doc2.date || '').trim();
        if (date1 !== date2) {
            return {
                isValid: false,
                reason: `Date mismatch: Document 1 shows "${doc1.date || 'Missing'}" but Document 2 shows "${doc2.date || 'Missing'}"`
            };
        }

        if (ref1 && ref2 && ref1 === ref2) {
            return {
                isValid: false,
                reason: `Duplicate slip reference: Both matching slips have the same reference/slip number: "${doc1.referenceNo}"`
            };
        }
    } else {
        // Group files by (amount, vehicleNo) for multi-row cancel entries
        const groups = {};
        for (const f of files) {
            const amt = f.extractedAmount;
            if (amt === undefined) continue; // still processing

            const cleanVeh = String(f.vehicleNo || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
            const key = `${amt}_${cleanVeh}`;
            if (!groups[key]) {
                groups[key] = [];
            }
            groups[key].push(f);
        }

        for (const [key, groupFiles] of Object.entries(groups)) {
            if (groupFiles.length !== 2) {
                return {
                    isValid: false,
                    reason: `Mismatch: Found ${groupFiles.length} slip(s) for LKR ${groupFiles[0].extractedAmount?.toLocaleString()} / Vehicle "${groupFiles[0].vehicleNo || ''}" (Each cancel entry requires exactly 2 matching slips)`
                };
            }

            const doc1 = groupFiles[0];
            const doc2 = groupFiles[1];
            const ref1 = String(doc1.referenceNo || '').trim().toLowerCase();
            const ref2 = String(doc2.referenceNo || '').trim().toLowerCase();

            if (ref1 && ref2 && ref1 === ref2) {
                return {
                    isValid: false,
                    reason: `Duplicate slip reference: Both matching slips for LKR ${doc1.extractedAmount?.toLocaleString()} / "${doc1.vehicleNo}" have the same reference/slip number: "${doc1.referenceNo}"`
                };
            }
        }
    }

    return { isValid: true };
};
