const express = require("express");
const { body } = require("express-validator");
const {
  getAddresses,
  createAddress,
  updateAddress,
  deleteAddress,
} = require("../controllers/addressController");
const { protect, disallowRoles } = require("../middleware/authMiddleware");
const validate = require("../middleware/validateMiddleware");

const router = express.Router();

router.use(protect, disallowRoles("admin", "seller"));

router.get("/", getAddresses);
router.post(
  "/",
  [
    body("fullName").trim().notEmpty().withMessage("Full name is required"),
    body("phone").trim().notEmpty().withMessage("Phone number is required"),
    body("addressLine1").trim().notEmpty().withMessage("Address line 1 is required"),
    body("city").trim().notEmpty().withMessage("City is required"),
    body("state").trim().notEmpty().withMessage("State is required"),
    body("postalCode").trim().notEmpty().withMessage("Postal code is required"),
    body("country").trim().notEmpty().withMessage("Country is required"),
  ],
  validate,
  createAddress
);
router.put(
  "/:id",
  [
    body("fullName").optional().trim().notEmpty().withMessage("Full name cannot be empty"),
    body("phone").optional().trim().notEmpty().withMessage("Phone number cannot be empty"),
    body("addressLine1").optional().trim().notEmpty().withMessage("Address line 1 cannot be empty"),
    body("city").optional().trim().notEmpty().withMessage("City cannot be empty"),
    body("state").optional().trim().notEmpty().withMessage("State cannot be empty"),
    body("postalCode").optional().trim().notEmpty().withMessage("Postal code cannot be empty"),
    body("country").optional().trim().notEmpty().withMessage("Country cannot be empty"),
    body("isDefault").optional().isBoolean().withMessage("isDefault must be a boolean"),
  ],
  validate,
  updateAddress
);
router.delete("/:id", deleteAddress);

module.exports = router;
