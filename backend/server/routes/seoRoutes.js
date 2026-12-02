const express = require("express");
const { getSitemap, getRobotsTxt, getLlmsTxt } = require("../controllers/sitemapController");

const router = express.Router();

router.get("/sitemap.xml", getSitemap);
router.get("/robots.txt", getRobotsTxt);
router.get("/llms.txt", getLlmsTxt);

module.exports = router;
