# Drop City Courier: the gasless relay the web app talks to.
# Secrets come from the host's secret store at run time (COURIER_KEY). Nothing secret is baked in.
FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
# Keep every file the Courier writes on a persistent volume mounted at /data,
# so the claim list, city history and appeals survive a restart.
ENV CLAIMS_FILE=/data/claims.json \
    CITY_STORE=/data/city-store.json \
    APPEALS_FILE=/data/appeals.json \
    REVIEW_FILE=/data/review.json \
    SCOUT_REPORT=/data/scout-report.json \
    AEVUM_RPC_URL=https://rpc-test.qday.info \
    PORT=8787
EXPOSE 8787
CMD ["node", "src/courier.js"]
