FROM node:22-bookworm
WORKDIR /app
COPY . .
RUN npm run build
ENV HOST=0.0.0.0
EXPOSE 8080
CMD ["npm", "start"]
