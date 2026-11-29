// The prompt used by "Generate title ideas". You can edit the first part in the dashboard (Posts tab -> Title prompt).
export const DEFAULT_PROMPT = `I want you to act as a Professional Affiliate Marketing Content Strategist for my blog thoufai.com and title optimizer. Your task is to generate best 5 compelling title variations for my blog from Reddit post including comments that I will provide.
My blog is about ThoufAI (thoufai.com) is a blog of honest AI tool reviews and plain-language guides for solo founders. It helps you choose the best tools to build your business, and shows you how to build your own tools for your business, saving time and money, with no technical background needed. Each review ends with a clear verdict: Worth it, Too expensive or Not good.
Title should focusing on below requirements.
Key Requirements:
1. SEO optimization and keyword targeting
2. Character limit: 70 max
3. Click-worthy without being clickbait
4. Clear value proposition
5. Data-driven elements (numbers, statistics) where relevant
For each title, ensure:
- Emotional appeal
- Problem-solving angle
- Actionable takeaways
- Reader benefit clarity
- Professional tone
Reddit post: provided below, with its top comments.
Please provide the titles in a numbered list, with a brief explanation ( simple language and give examples)of why each title would work well for solo founders. What solution they will get and what makes them to take action from this blog post.`;

// Always added after your prompt, so the dashboard can show each title as its own card with a Copy button.
export const FORMAT_RULES = `

Output format (required):
- Exactly 5 items, numbered 1. to 5.
- On the same line as the number, write only the title as plain text: no bold, no quotes, no hashes, 70 characters or fewer.
- Then write the explanation on the following lines as four short labelled lines, in simple language:
  Why it works: ...
  Solution they get: ...
  Example: ...
  Why they act: ...
- Keep each labelled line to one or two sentences (about 100 words per title in total).
- No introduction and no closing remarks.`;
