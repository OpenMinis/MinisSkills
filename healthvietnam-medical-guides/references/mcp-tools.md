# Health Vietnam MCP Tools Reference

- Endpoint: `https://healthvietnam.com/mcp` (Streamable HTTP, zero auth)
- Required header: explicit descriptive `User-Agent` (avoid default scraper strings)
- Upstream install (optional): `npx skills add healthvietnam/healthvietnam.com`

## Verified Tools (`tools/list`, 12 tools)

1. `search_medical_guides(query, lang, limit)`
2. `get_medical_knowledge_graph(slug, topic, hub, tool, lang)`
3. `search_medical_hubs(query, kind, lang, limit)`
4. `list_health_topics(lang)`
5. `recommend_clinical_tools(query, lab_keys, limit, lang)`
6. `calculate_health_metric(tool, inputs, lang)`
7. `get_clinical_methodology(tool, lang)`
8. `get_health_quiz_methodology(quiz, lang)`
9. `calculate_vn_salary_benefits(tool, inputs, lang)`
10. `search_medical_directory(query, province, facility_type, specialty, bhyt_only, international_only, lang, limit)`
11. `search_healthcare_jobs(query, track, category, sector, profession, city, province, companySize, license, includeKnowledge, scope, lang, limit)`
12. `get_career_knowledge_graph(kind, slug, lang)`
