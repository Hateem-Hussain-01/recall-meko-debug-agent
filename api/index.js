// Vercel Serverless entrypoint: re-export the Express app.
// server/index.js only calls app.listen() when run directly.
import app from "../server/index.js";

export default app;
