const AWS = require("aws-sdk");

const { AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_REGION, S3_BUCKET_NAME, S3_ENDPOINT, S3_PUBLIC_ENDPOINT } = process.env;

// Локально (MinIO из docker-compose): S3_ENDPOINT — адрес для API внутри докера, S3_PUBLIC_ENDPOINT — для браузера.
// На проде оба пустые — обычный AWS S3.
const client = (endpoint) =>
  new AWS.S3({
    accessKeyId: AWS_ACCESS_KEY_ID,
    secretAccessKey: AWS_SECRET_ACCESS_KEY,
    region: AWS_REGION,
    signatureVersion: "v4",
    ...(endpoint && { endpoint, s3ForcePathStyle: true }),
  });

const s3 = client(S3_ENDPOINT);
// Ссылку на загрузку подписываем адресом, который открывает браузер.
const s3Public = S3_PUBLIC_ENDPOINT ? client(S3_PUBLIC_ENDPOINT) : s3;
const fileUrl = (key) =>
  S3_PUBLIC_ENDPOINT
    ? `${S3_PUBLIC_ENDPOINT}/${S3_BUCKET_NAME}/${key}`
    : `https://${S3_BUCKET_NAME}.s3.${AWS_REGION}.amazonaws.com/${key}`;

module.exports = { s3, s3Public, fileUrl };
