---
name: healthvietnam-medical-guides
description: >
  Look up evidence-based medical guides, ICD-10 and WHO ATC reference hubs,
  Vietnam hospital directory entries, and run deterministic WHO Asia-Pacific
  clinical calculators via Health Vietnam's zero-auth remote MCP server. Use
  whenever the user asks to compute WHO Asia-Pacific BMI, look up clinical
  risk scores or screening methodology, verify Vietnam clinic/hospital BHYT
  status, or compare medical guides across English, Vietnamese, and other
  locales.
---

# Health Vietnam Medical Guides & WHO-APAC Clinical Calculators

Query [Health Vietnam](https://github.com/healthvietnam/healthvietnam.com)
(`CC BY 4.0`) over its zero-auth Streamable HTTP MCP server at
`https://healthvietnam.com/mcp` to ground medical reference answers and run
deterministic clinical formulas without local setup or API keys.

## Connection Rules

- Connect to `https://healthvietnam.com/mcp` using Streamable HTTP transport (`POST` JSON-RPC 2.0).
- Always send an explicit descriptive `User-Agent` header (for example `minisskills-healthvietnam/1.0`) because default scraper user agents receive `HTTP 403`.
- Do not send patient-identifying details (PHI) or personal secrets; all tools are read-only and stateless.

## Workflow

1. **Clinical calculations & screening:**
   - Call `recommend_clinical_tools(query, lab_keys, limit, lang)` first to discover exact calculator slugs across all 41 clinical tools (including 16 core WHO Asia-Pacific calculators and 37 stateless MCP calculators).
   - Call `calculate_health_metric(tool, inputs, lang)` with structured numeric inputs to get deterministic outputs rather than doing mental arithmetic.
   - Call `get_clinical_methodology(tool, lang)` when explaining WHO Asia-Pacific vs global thresholds or citing guidelines.
2. **Medical knowledge & hub lookup:**
   - Call `search_medical_guides(query, lang, limit)` to search evidence-based articles across active languages.
   - Call `search_medical_hubs(query, kind, lang, limit)` for standardized ICD-10 conditions, WHO ATC drug classes, or vaccines.
   - Call `get_medical_knowledge_graph(slug, topic, hub, tool, lang)` to inspect connected guides, hubs, and tools.
3. **Vietnam facility directory:**
   - Call `search_medical_directory(query, province, facility_type, specialty, bhyt_only, international_only, lang, limit)` to verify hospital/clinic details across 134,700+ facilities.

## Output format

Always structure clinical tool responses clearly:

- **Result**: exact metric value and WHO Asia-Pacific / standard classification returned by `calculate_health_metric`
- **Methodology & Thresholds**: concise summary from `get_clinical_methodology`
- **Sources**: canonical `healthvietnam.com` URLs from tool output
- **Note**: clear educational / non-diagnostic clinical disclaimer

## Examples

**Example 1**
Input: "Calculate WHO Asia-Pacific BMI for 68 kg at 172 cm and explain the cutoff."
Output: Calls `calculate_health_metric` (`tool="bmi"`) and `get_clinical_methodology` (`tool="bmi"`), reports BMI `22.99 kg/m^2` (Normal under WHO-APAC `< 23.0`), explains overweight threshold `>= 23.0`, and cites the returned URL.

**Example 2**
Input: "Find BHYT-covered cardiology hospitals in Da Nang."
Output: Calls `search_medical_directory` with `province="da-nang"`, `specialty="cardiology"`, `bhyt_only=true`, and returns verified directory entries with canonical links.

See [MCP Tools Reference](references/mcp-tools.md) for all 12 read-only MCP tool schemas.
