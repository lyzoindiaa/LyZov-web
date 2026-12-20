class ApiFeatures {
  constructor(query, queryString) {
    this.query = query;
    this.queryString = queryString;
  }

  search() {
    if (typeof this.queryString.search === "string" && this.queryString.search.trim()) {
      const searchPattern = this.queryString.search.trim().slice(0, 120);
      const escapedPattern = searchPattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const keywordParts = searchPattern
        .split(/[\s,]+/)
        .map((part) => part.trim())
        .filter(Boolean);

      const orConditions = [
        { title: { $regex: escapedPattern, $options: "i" } },
        { description: { $regex: escapedPattern, $options: "i" } },
        { lyId: { $regex: escapedPattern, $options: "i" } },
        { sku: { $regex: escapedPattern, $options: "i" } },
        { searchKeyword: { $regex: escapedPattern, $options: "i" } },
        { tags: { $regex: escapedPattern, $options: "i" } },
      ];

      // For multi-word queries, require ALL words to match (word-bounded for short tokens like "or")
      // so payloads like "or ''" never match unrelated words such as "decorative".
      if (keywordParts.length > 1) {
        const andConditions = keywordParts.map((part) => {
          const escapedPart = part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          const boundedPattern = part.length <= 3 ? `\\b${escapedPart}\\b` : escapedPart;
          return {
            $or: [
              { title: { $regex: boundedPattern, $options: "i" } },
              { description: { $regex: boundedPattern, $options: "i" } },
              { searchKeyword: { $regex: boundedPattern, $options: "i" } },
              { tags: { $regex: boundedPattern, $options: "i" } },
            ],
          };
        });
        orConditions.push({ $and: andConditions });
      }

      this.query = this.query.find({ $or: orConditions });
    }
    return this;
  }

  filter() {
    const queryObj = { ...this.queryString };
    const excludedFields = [
      "page",
      "sort",
      "limit",
      "fields",
      "search",
      "__p",
      "path",
      "path*",
      "includeInactive",
    ];
    excludedFields.forEach((field) => delete queryObj[field]);

    // Also remove any parameter starting with __ or utm_ or ref
    Object.keys(queryObj).forEach((key) => {
      if (key.startsWith("__") || key.startsWith("utm_") || key === "ref" || key === "_") {
        delete queryObj[key];
      }
    });

    if (queryObj.category) {
      const catId = queryObj.category;
      delete queryObj.category;
      this.query = this.query.find({
        $or: [{ categoryPath: catId }, { category: catId }],
      });
    }

    if (queryObj.brand) {
      this.query = this.query.find({ brand: queryObj.brand });
      delete queryObj.brand;
    }

    if (queryObj.minPrice || queryObj.maxPrice) {
      const effectivePriceExpr = {
        $cond: [
          { $and: [{ $ne: ["$discountPrice", null] }, { $gt: ["$discountPrice", 0] }] },
          "$discountPrice",
          "$price",
        ],
      };
      const exprConditions = [];
      if (queryObj.minPrice !== undefined && queryObj.minPrice !== "") {
        const minNum = Number(queryObj.minPrice);
        if (!Number.isNaN(minNum)) {
          exprConditions.push({ $gte: [effectivePriceExpr, minNum] });
        }
      }
      if (queryObj.maxPrice !== undefined && queryObj.maxPrice !== "") {
        const maxNum = Number(queryObj.maxPrice);
        if (!Number.isNaN(maxNum)) {
          exprConditions.push({ $lte: [effectivePriceExpr, maxNum] });
        }
      }
      delete queryObj.minPrice;
      delete queryObj.maxPrice;
      if (exprConditions.length > 0) {
        this.query = this.query.find({
          $expr: exprConditions.length === 1 ? exprConditions[0] : { $and: exprConditions },
        });
      }
    }

    if (queryObj.minRating) {
      const ratingVal = Number(queryObj.minRating);
      delete queryObj.minRating;
      if (!Number.isNaN(ratingVal)) {
        this.query = this.query.find({ ratingsAverage: { $gte: ratingVal } });
      }
    }

    // Only allow known Product schema fields in the generic query object
    const allowedFilterFields = new Set([
      "isFeatured",
      "isNewArrival",
      "isTrending",
      "color",
      "tags",
    ]);

    Object.keys(queryObj).forEach((key) => {
      if (!allowedFilterFields.has(key)) {
        delete queryObj[key];
      } else if (queryObj[key] === undefined || queryObj[key] === "") {
        delete queryObj[key];
      }
    });

    if (Object.keys(queryObj).length > 0) {
      let queryStr = JSON.stringify(queryObj);
      queryStr = queryStr.replace(/(?<!\$)\b(gte|gt|lte|lt)\b/g, (match) => `$${match}`);
      this.query = this.query.find(JSON.parse(queryStr));
    }

    return this;
  }

  sort() {
    if (this.queryString.sort) {
      const sortMap = {
        "price-asc": "price",
        "price-desc": "-price",
        newest: "-createdAt",
        oldest: "createdAt",
        "rating-desc": "-ratingsAverage",
        popular: "-numSold",
      };
      const sortBy = sortMap[this.queryString.sort] || this.queryString.sort.split(",").join(" ");
      this.query = this.query.sort(sortBy);
    } else {
      this.query = this.query.sort("-createdAt");
    }
    return this;
  }

  limitFields() {
    if (this.queryString.fields) {
      const fields = this.queryString.fields.split(",").join(" ");
      this.query = this.query.select(fields);
    } else {
      this.query = this.query.select("-__v");
    }
    return this;
  }

  paginate() {
    const page = Math.max(1, parseInt(this.queryString.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(this.queryString.limit, 10) || 12));
    const skip = (page - 1) * limit;

    this.query = this.query.skip(skip).limit(limit);
    this.pagination = { page, limit };
    return this;
  }
}

module.exports = ApiFeatures;
