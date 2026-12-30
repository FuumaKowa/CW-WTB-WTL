const propertyWords = /\b(?:harga|price|sewa|rental|rent|deposit|keluasan|saiz|size|built[- ]up|location|lokasi|alamat|address|furnished|furnish|perabot|freehold|leasehold|geran|strata|parking|tingkat|floor|condition|renovated|renovasi|bedrooms?|bathrooms?|bilik|kelengkapan)\b/i;
const unitValue = /(?:\bRM\s*\d|\b\d[\d,.]*\s*(?:sq\.?\s*ft|sqft|kps|acres?|ekar|bilik|bedrooms?|bathrooms?)\b|\b\d{1,3}\s*(?:x|×)\s*\d{1,3}\b)/i;
const shortAnswer = /^(?:\d[\d,.]*(?:\s*(?:k|juta|bulan|tahun|ft))?|fully|partial(?:ly)?|unfurnished|kosong|non bumi|bumi lot)$/i;

export function givesPropertyDetails(body) {
  return unitValue.test(body) || propertyWords.test(body);
}

export function suppliesPropertyValue(body) {
  return unitValue.test(body) || (propertyWords.test(body) && /\b\d{1,3}(?:[,.]\d+)*\s*(?:k|juta|ribu)\b|\b\d{3,}\b/i.test(body));
}

export function answersPropertyQuestion(body, prompt) {
  return shortAnswer.test(body) && propertyWords.test(prompt ?? '');
}

export function ownerPropertyFields(body) {
  const locality = body.match(/^(?:location|lokasi|area|kawasan)[ \t]*:[ \t]*(?:\r?\n[ \t]*)?[*•-]?[ \t]*([^\r\n,]+)/im)?.[1]?.trim();
  const selling = /\b(?:selling price|asking price for sale|harga jual(?:an)?)\s*[:\-]?\s*RM\s*\d/i.test(body);
  const renting = /\b(?:rental price|monthly rent|sewa bulanan)\s*[:\-]?\s*RM\s*\d/i.test(body);
  return {
    area: locality && /^[\p{L}][\p{L}\p{N} .'’-]{1,60}$/u.test(locality) ? locality : null,
    transaction: selling === renting ? null : selling ? 'WTS' : 'WTL'
  };
}
