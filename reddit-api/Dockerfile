FROM oven/bun:1
WORKDIR /app
COPY index.tsx ./
COPY src ./src
ENV PORT=3000
EXPOSE 3000
CMD ["bun", "run", "index.tsx"]
